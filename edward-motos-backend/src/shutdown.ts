import type { Server } from 'node:http';

export type ShutdownOptions = {
    server: Server;
    /** Cierre de cada conexión, con el nombre que aparece en el registro. */
    closers: Record<string, () => Promise<void>>;
    timeoutMs?: number;
    /** Debe ser menor que `timeoutMs`, para que quede tiempo de cerrar las conexiones. */
    httpTimeoutMs?: number;
    exit?: (codigo: number) => void;
};

/**
 * Deja de aceptar conexiones HTTP y espera a que terminen las peticiones en curso.
 * `server.close` solo cierra las conexiones libres en el momento de llamarla: una conexión
 * keep-alive que estaba atendiendo una petición queda abierta después de responder, así que
 * se revisan cada 100 ms hasta que no quede ninguna. Si al vencer el plazo queda alguna (una
 * petición larga o un cliente que no termina de enviarla), se cortan todas.
 *
 * @param server - Servidor HTTP que está escuchando.
 * @param timeoutMs - Milisegundos que se espera antes de cortar las conexiones abiertas.
 * @returns `true` si las conexiones terminaron solas; `false` si hubo que cortarlas.
 * @throws Si el servidor no estaba escuchando.
 */
function closeServer(server: Server, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve, reject) => {
        let terminaronSolas = true;
        const revision = setInterval(() => server.closeIdleConnections(), 100);
        const limite = setTimeout(() => {
            console.error(`Quedan conexiones HTTP abiertas tras ${timeoutMs} ms: se cortan`);
            terminaronSolas = false;
            server.closeAllConnections();
        }, timeoutMs);

        server.close((error) => {
            clearInterval(revision);
            clearTimeout(limite);
            if (error) {
                reject(error);
            } else {
                resolve(terminaronSolas);
            }
        });
    });
}

/**
 * Cierra primero el servidor HTTP y después las conexiones, para que las peticiones en curso
 * todavía puedan usarlas. Un fallo no impide cerrar lo demás.
 *
 * @param server - Servidor HTTP que está escuchando.
 * @param closers - Cierre de cada conexión, con su nombre.
 * @param httpTimeoutMs - Milisegundos antes de cortar las conexiones HTTP abiertas.
 * @returns `true` si todo se cerró sin errores ni conexiones cortadas; el detalle queda en
 *   el registro.
 */
async function closeInOrder(
    server: Server,
    closers: ShutdownOptions['closers'],
    httpTimeoutMs: number,
): Promise<boolean> {
    let sinFallos = true;

    try {
        sinFallos = await closeServer(server, httpTimeoutMs);
    } catch (error) {
        console.error('No se pudo cerrar el servidor HTTP', error);
        sinFallos = false;
    }

    await Promise.all(
        Object.entries(closers).map(async ([nombre, cerrar]) => {
            try {
                await cerrar();
            } catch (error) {
                console.error(`No se pudo cerrar la conexión: ${nombre}`, error);
                sinFallos = false;
            }
        }),
    );

    return sinFallos;
}

/**
 * Prepara el cierre ordenado de la API. El proceso termina con código 0 si todo se cierra bien,
 * y con 1 si algún cierre falla, hay que cortar conexiones HTTP o se supera el tiempo límite.
 *
 * @param opciones - Qué cerrar y cómo.
 * @param opciones.server - Servidor HTTP que está escuchando.
 * @param opciones.closers - Cierre de cada conexión, con su nombre.
 * @param opciones.timeoutMs - Milisegundos antes de forzar la salida; 8000 por defecto, menos
 *   que los 10 segundos que espera `docker stop`.
 * @param opciones.httpTimeoutMs - Milisegundos antes de cortar las conexiones HTTP que sigan
 *   abiertas, para alcanzar a cerrar las demás; 5000 por defecto.
 * @param opciones.exit - Función que termina el proceso; por defecto, `process.exit`.
 * @returns La función que atiende la señal. Una señal repetida no inicia otro cierre.
 */
export function createShutdown({
    server,
    closers,
    timeoutMs = 8000,
    httpTimeoutMs = 5000,
    exit = process.exit,
}: ShutdownOptions) {
    let cierre: Promise<void> | undefined;

    /**
     * Ejecuta el cierre una sola vez y termina el proceso.
     *
     * @param signal - Señal recibida, para el registro.
     * @returns Una promesa que se resuelve después de llamar a `exit`.
     */
    async function closeAndExit(signal: string): Promise<void> {
        console.log(`${signal} recibida: cerrando la API`);
        const limite = setTimeout(() => {
            console.error(`El cierre superó ${timeoutMs} ms: se fuerza la salida`);
            exit(1);
        }, timeoutMs);

        const sinFallos = await closeInOrder(server, closers, httpTimeoutMs);

        clearTimeout(limite);
        console.log('API detenida');
        exit(sinFallos ? 0 : 1);
    }

    /**
     * Inicia el cierre, o devuelve el que ya está en marcha.
     *
     * @param signal - Señal recibida.
     * @returns La promesa del único cierre.
     */
    return function shutdownOnSignal(signal: string): Promise<void> {
        cierre ??= closeAndExit(signal);
        return cierre;
    };
}
