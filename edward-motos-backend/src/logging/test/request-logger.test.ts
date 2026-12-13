import { connect } from 'node:net';
import express, { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createCapturedLogger } from '../../test-utils/log-capture.js';
import { createRequestLogger } from '../request-logger.js';

const CAMPOS_PERMITIDOS = ['abortada', 'duracionMs', 'estado', 'metodo', 'msg', 'nivel', 'ruta', 'time', 'usuarioId'];

/**
 * Arma una aplicación mínima con el registro de peticiones y rutas de prueba.
 *
 * @returns La aplicación y el logger que captura lo que se escribe.
 */
function buildApp() {
    const captura = createCapturedLogger();
    const app = express();
    app.use(createRequestLogger(captura.logger));
    app.use(express.json());

    const clientes = Router();
    clientes.get('/error', () => {
        throw new Error('falla dentro del router');
    });
    clientes.get('/:id', (req, res) => {
        res.json({ id: req.params.id });
    });
    app.use('/api/v1/clientes', clientes);

    app.get('/ok', (_req, res) => {
        res.json({ ok: true });
    });
    app.post('/login', (_req, res) => {
        res.status(400).json({ codigo: 'VALIDACION' });
    });
    app.get('/falla', (_req, res) => {
        res.status(500).json({ codigo: 'ERROR_INTERNO' });
    });
    app.get('/con-usuario', (_req, res) => {
        res.locals.usuarioId = 42;
        res.json({ ok: true });
    });
    app.get('/usuario-raro', (_req, res) => {
        res.locals.usuarioId = { correo: 'ana@ejemplo.com' };
        res.json({ ok: true });
    });
    // Nunca responde: la prueba corta la conexión desde el cliente
    app.get('/lenta', () => undefined);
    return { app, captura };
}

/**
 * Envía una petición HTTP/1.1 con la línea de petición tal cual, sin que el cliente la normalice,
 * y espera a que el servidor responda o cierre.
 *
 * @param puerto - Puerto local donde escucha el servidor.
 * @param lineaPeticion - Primera línea de la petición, por ejemplo `GET /ruta HTTP/1.1`.
 * @returns Una promesa que se resuelve con el texto que respondió el servidor.
 */
function peticionCruda(puerto: number, lineaPeticion: string): Promise<string> {
    return new Promise((resolver, rechazar) => {
        let respuesta = '';
        const conexion = connect(puerto, '127.0.0.1', () => {
            conexion.write(`${lineaPeticion}\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
        });
        conexion.on('data', (trozo) => {
            respuesta += trozo.toString();
        });
        conexion.on('close', () => setTimeout(() => resolver(respuesta), 50));
        conexion.on('error', rechazar);
    });
}

describe('createRequestLogger', () => {
    it('escribe una sola línea JSON por petición con los campos permitidos', async () => {
        const { app, captura } = buildApp();

        await request(app).get('/ok');

        expect(captura.lineas).toHaveLength(1);
        const [linea] = captura.lineas;
        expect(linea).toMatchObject({ nivel: 'info', msg: 'peticion', metodo: 'GET', ruta: '/ok', estado: 200, usuarioId: null });
        expect(linea?.duracionMs).toEqual(expect.any(Number));
        expect(linea?.duracionMs as number).toBeGreaterThanOrEqual(0);
        expect(new Date(linea?.time as string).toISOString()).toBe(linea?.time);
        expect(Object.keys(linea ?? {}).every((campo) => CAMPOS_PERMITIDOS.includes(campo))).toBe(true);
        expect(linea).not.toHaveProperty('pid');
        expect(linea).not.toHaveProperty('hostname');
    });

    it('no escribe contraseñas, tokens, cookies, cabeceras ni la query string', async () => {
        const { app, captura } = buildApp();

        await request(app)
            .post('/login?busqueda=Ana%20Perez&token=TOKEN_EN_QUERY')
            .set('Cookie', 'access_token=COOKIE_SECRETA')
            .set('Authorization', 'Bearer BEARER_SECRETO')
            .set('X-CSRF-Token', 'CSRF_SECRETO')
            .send({ correo: 'ana@ejemplo.com', contrasena: 'CONTRASENA_SECRETA' });

        for (const secreto of [
            'TOKEN_EN_QUERY',
            'Ana',
            'COOKIE_SECRETA',
            'BEARER_SECRETO',
            'CSRF_SECRETO',
            'ana@ejemplo.com',
            'CONTRASENA_SECRETA',
        ]) {
            expect(captura.texto).not.toContain(secreto);
        }
        expect(captura.lineas[0]).toMatchObject({ metodo: 'POST', ruta: '/login', estado: 400 });
    });

    it.each([
        { ruta: '/ok', nivel: 'info', estado: 200 },
        { ruta: '/login', nivel: 'warn', estado: 400, metodo: 'post' as const },
        { ruta: '/no-existe', nivel: 'warn', estado: 404 },
        { ruta: '/falla', nivel: 'error', estado: 500 },
    ])('registra $estado con nivel $nivel', async ({ ruta, nivel, estado, metodo = 'get' }) => {
        const { app, captura } = buildApp();

        await (metodo === 'post' ? request(app).post(ruta) : request(app).get(ruta));

        expect(captura.lineas[0]).toMatchObject({ nivel, estado });
    });

    it('registra la ruta completa de una ruta de un router montado, también si responde con error', async () => {
        const { app, captura } = buildApp();

        await request(app).get('/api/v1/clientes/12345');
        await request(app).get('/api/v1/clientes/error');

        expect(captura.lineas.map((linea) => [linea.ruta, linea.estado])).toEqual([
            ['/api/v1/clientes/12345', 200],
            ['/api/v1/clientes/error', 500],
        ]);
    });

    it('registra la ruta pedida, sin query string, cuando ninguna ruta atiende la petición', async () => {
        const { app, captura } = buildApp();

        await request(app).get('/api/no-existe?busqueda=Ana');

        expect(captura.lineas[0]).toMatchObject({ ruta: '/api/no-existe', estado: 404 });
        expect(captura.texto).not.toContain('Ana');
    });

    it('con una URI absoluta registra solo la ruta, sin usuario, clave, host ni query string', async () => {
        const { app, captura } = buildApp();
        const servidor = app.listen(0);

        try {
            const { port } = servidor.address() as { port: number };
            await peticionCruda(port, 'GET http://usuario:CLAVE_SECRETA@evil.example/api/v1/clientes/5?token=TOKEN_SECRETO HTTP/1.1');

            expect(captura.lineas[0]).toMatchObject({ ruta: '/api/v1/clientes/5' });
            expect(captura.texto).not.toMatch(/CLAVE_SECRETA|TOKEN_SECRETO|evil\.example|usuario:/);
        } finally {
            servidor.closeAllConnections();
            servidor.close();
        }
    });

    it('con una URI que no se puede interpretar registra un texto fijo, no lo que envió el cliente', async () => {
        const { app, captura } = buildApp();
        const servidor = app.listen(0);

        try {
            const { port } = servidor.address() as { port: number };
            // Node acepta esta línea de petición, pero `new URL` la rechaza (host vacío)
            await peticionCruda(port, 'GET http://usuario:CLAVE_SECRETA@/api HTTP/1.1');

            expect(captura.lineas[0]).toMatchObject({ ruta: '(ruta no interpretable)' });
            expect(captura.texto).not.toContain('CLAVE_SECRETA');
        } finally {
            servidor.closeAllConnections();
            servidor.close();
        }
    });

    it('registra el id de usuario cuando la autenticación lo fija y es un número', async () => {
        const { app, captura } = buildApp();

        await request(app).get('/con-usuario');

        expect(captura.lineas[0]).toMatchObject({ usuarioId: 42 });
    });

    it('ignora un id de usuario que no sea un número, para no escribir otros datos', async () => {
        const { app, captura } = buildApp();

        await request(app).get('/usuario-raro');

        expect(captura.lineas[0]).toMatchObject({ usuarioId: null });
        expect(captura.texto).not.toContain('ana@ejemplo.com');
    });

    it('registra una sola vez, con abortada: true, si el cliente corta la conexión', async () => {
        const { app, captura } = buildApp();
        const servidor = app.listen(0);

        try {
            const { port } = servidor.address() as { port: number };
            const controlador = new AbortController();
            const intento = fetch(`http://127.0.0.1:${port}/lenta`, { signal: controlador.signal }).catch(() => undefined);
            await new Promise((resolver) => setTimeout(resolver, 100));
            controlador.abort();
            await intento;
            await new Promise((resolver) => setTimeout(resolver, 100));

            expect(captura.lineas).toHaveLength(1);
            expect(captura.lineas[0]).toMatchObject({
                metodo: 'GET',
                ruta: '/lenta',
                abortada: true,
                nivel: 'warn', // no es un éxito aunque la respuesta tuviera estado 200
            });
        } finally {
            servidor.closeAllConnections();
            servidor.close();
        }
    });
});
