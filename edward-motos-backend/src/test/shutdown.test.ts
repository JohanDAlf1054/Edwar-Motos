import { createServer, type RequestListener, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShutdown } from '../shutdown.js';

const servidores: Server[] = [];

/**
 * Pone a escuchar un servidor HTTP en un puerto libre.
 *
 * @param atender - Función que responde las peticiones.
 * @returns El servidor y su URL.
 */
async function startServer(atender: RequestListener = (_req, res) => res.end('ok')) {
    const server = createServer(atender);
    servidores.push(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    return { server, port, url: `http://localhost:${port}` };
}

/**
 * Abre una conexión TCP contra el servidor, envía el texto indicado y la deja abierta.
 *
 * @param server - Servidor al que se conecta.
 * @param port - Puerto en el que escucha.
 * @param enviado - Texto que se envía; vacío para no enviar nada.
 * @returns Una promesa que se resuelve cuando el servidor ya recibió la conexión y el texto.
 */
async function openHangingConnection(server: Server, port: number, enviado: string): Promise<void> {
    const aceptada = new Promise<void>((resolve) => {
        server.once('connection', (socket) => {
            if (enviado) {
                socket.once('data', () => resolve());
            } else {
                resolve();
            }
        });
    });
    const cliente = connect(port, 'localhost', () => cliente.write(enviado));
    cliente.on('error', () => {}); // el servidor la corta a propósito
    await aceptada;
}

describe('createShutdown', () => {
    beforeEach(() => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        for (const server of servidores.splice(0)) {
            server.closeAllConnections();
            server.close();
        }
    });

    it('cierra el servidor y después las conexiones, y termina con código 0', async () => {
        const { server } = await startServer();
        const escuchando: boolean[] = [];
        const postgresql = vi.fn(async () => void escuchando.push(server.listening));
        const mongodb = vi.fn(async () => void escuchando.push(server.listening));
        const exit = vi.fn();

        await createShutdown({ server, closers: { postgresql, mongodb }, exit })('SIGTERM');

        expect(escuchando).toEqual([false, false]);
        expect(exit).toHaveBeenCalledExactlyOnceWith(0);
    });

    it('espera la petición en curso antes de cerrar las conexiones, sin agotar el keep-alive', async () => {
        const eventos: string[] = [];
        let recibida!: () => void;
        const llegada = new Promise<void>((resolve) => (recibida = resolve));
        const { server, url } = await startServer((_req, res) => {
            recibida();
            setTimeout(() => {
                eventos.push('respuesta');
                res.end('ok');
            }, 100);
        });
        // fetch mantiene la conexión abierta (keep-alive), como un navegador o Nginx
        const peticion = fetch(url).then((respuesta) => respuesta.text());
        await llegada;
        const inicio = Date.now();

        await createShutdown({
            server,
            closers: { postgresql: async () => void eventos.push('cierre') },
            exit: vi.fn(),
        })('SIGINT');

        await expect(peticion).resolves.toBe('ok');
        expect(eventos).toEqual(['respuesta', 'cierre']);
        expect(Date.now() - inicio).toBeLessThan(2000);
    });

    it('cierra las demás conexiones si una falla y termina con código 1', async () => {
        const { server } = await startServer();
        const falla = new Error('no cerró');
        const mongodb = vi.fn(async () => {});
        const exit = vi.fn();

        await createShutdown({ server, closers: { postgresql: () => Promise.reject(falla), mongodb }, exit })('SIGTERM');

        expect(mongodb).toHaveBeenCalledOnce();
        expect(console.error).toHaveBeenCalledWith('No se pudo cerrar la conexión: postgresql', falla);
        expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    });

    it('cierra las conexiones aunque el servidor no estuviera escuchando, y termina con código 1', async () => {
        const mongodb = vi.fn(async () => {});
        const exit = vi.fn();

        await createShutdown({ server: createServer(), closers: { mongodb }, exit })('SIGTERM');

        expect(mongodb).toHaveBeenCalledOnce();
        expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    });

    it('fuerza la salida con código 1 si el cierre supera el tiempo límite', async () => {
        const { server } = await startServer();
        const exit = vi.fn();

        void createShutdown({
            server,
            closers: { postgresql: () => new Promise<void>(() => {}) },
            timeoutMs: 50,
            exit,
        })('SIGTERM');

        await vi.waitFor(() => expect(exit).toHaveBeenCalledExactlyOnceWith(1));
    });

    it.each([
        { caso: 'un cliente que no envía nada', enviado: '' },
        { caso: 'un cliente que no termina las cabeceras', enviado: 'GET / HTTP/1.1\r\nHost: x\r\n' },
        { caso: 'una petición que no se responde', enviado: 'GET / HTTP/1.1\r\nHost: x\r\n\r\n' },
    ])('corta la conexión de $caso y cierra las bases, con código 1', async ({ enviado }) => {
        const { server, port } = await startServer(() => {});
        await openHangingConnection(server, port, enviado);
        const mongodb = vi.fn(async () => {});
        const exit = vi.fn();

        await createShutdown({ server, closers: { mongodb }, httpTimeoutMs: 50, exit })('SIGTERM');

        expect(mongodb).toHaveBeenCalledOnce();
        expect(console.error).toHaveBeenCalledWith('Quedan conexiones HTTP abiertas tras 50 ms: se cortan');
        expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    });

    it('corta las conexiones HTTP a los 5 segundos por defecto', async () => {
        const { server, port } = await startServer();
        await openHangingConnection(server, port, '');
        const mongodb = vi.fn(async () => {});
        const exit = vi.fn();
        vi.useFakeTimers();

        const cierre = createShutdown({ server, closers: { mongodb }, exit })('SIGTERM');
        await vi.advanceTimersByTimeAsync(4999);
        expect(mongodb).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await cierre;

        expect(mongodb).toHaveBeenCalledOnce();
        expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    });

    it('fuerza la salida a los 8 segundos por defecto', async () => {
        const { server } = await startServer();
        const exit = vi.fn();
        vi.useFakeTimers();

        void createShutdown({ server, closers: { postgresql: () => new Promise<void>(() => {}) }, exit })('SIGTERM');
        await vi.advanceTimersByTimeAsync(7999);
        expect(exit).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    });

    it('no inicia otro cierre si llega una segunda señal', async () => {
        const { server } = await startServer();
        const mongodb = vi.fn(async () => {});
        const exit = vi.fn();
        const shutdown = createShutdown({ server, closers: { mongodb }, exit });

        const primero = shutdown('SIGINT');
        const segundo = shutdown('SIGTERM');
        await Promise.all([primero, segundo]);

        expect(segundo).toBe(primero);
        expect(mongodb).toHaveBeenCalledOnce();
        expect(exit).toHaveBeenCalledOnce();
    });

    it('termina el proceso con process.exit si no se indica otra función', async () => {
        const { server } = await startServer();
        const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

        await createShutdown({ server, closers: {} })('SIGTERM');

        expect(exit).toHaveBeenCalledExactlyOnceWith(0);
    });
});
