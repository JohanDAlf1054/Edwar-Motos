import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCapturedLogger } from '../test-utils/log-capture.js';

const AUTORIZADO = 'https://app.ejemplo.com';
const OTRO = 'https://otro-sitio.com';

let createApp: typeof import('../app.js').createApp;
let webRoot: string;

const healthChecks = { postgresql: async () => {}, mongodb: async () => {} };

/**
 * Crea la aplicación sin bases de datos reales, con la web de prueba.
 *
 * @param corsOrigin - Origen autorizado, o `undefined` para dejar el de `CORS_ORIGIN` (vacía en las pruebas).
 * @param logger - Logger del registro técnico.
 * @returns La aplicación Express.
 */
function createCorsApp(corsOrigin?: string, logger = createCapturedLogger().logger) {
    return createApp({ corsOrigin, webRoot, healthChecks, logger });
}

/**
 * Nombres de las cabeceras CORS presentes en una respuesta.
 *
 * @param cabeceras - Cabeceras de la respuesta.
 * @returns Los nombres que empiezan por `access-control-`.
 */
function listCorsHeaders(cabeceras: Record<string, unknown>): string[] {
    return Object.keys(cabeceras).filter((nombre) => nombre.startsWith('access-control-'));
}

beforeAll(async () => {
    // env.ts solo exige que existan: estas pruebas no abren ninguna conexión
    process.env.DATABASE_URL ??= 'postgresql://usuario:clave@localhost:5433/edwar';
    process.env.MONGODB_URI ??= 'mongodb://localhost:27017/edwar?replicaSet=rs0';
    ({ createApp } = await import('../app.js'));

    webRoot = await mkdtemp(path.join(tmpdir(), 'cors-web-'));
    await mkdir(path.join(webRoot, 'assets'));
    await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>Edwar Motos</title>');
    await writeFile(path.join(webRoot, 'assets', 'app-abc123.js'), 'console.log("web")');
});

afterAll(async () => {
    const { disconnectPrisma } = await import('../db/prisma.js');
    await disconnectPrisma();
    await rm(webRoot, { recursive: true, force: true });
});

describe('CORS de la API (RNF15)', () => {
    it('autoriza al origen configurado en GET /api/health', async () => {
        const res = await request(createCorsApp(AUTORIZADO)).get('/api/health').set('Origin', AUTORIZADO);

        expect(res.status).toBe(200);
        expect(res.headers['access-control-allow-origin']).toBe(AUTORIZADO);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
    });

    it('atiende a otro origen sin darle permiso', async () => {
        const res = await request(createCorsApp(AUTORIZADO)).get('/api/health').set('Origin', OTRO);

        expect(res.status).toBe(200);
        expect(listCorsHeaders(res.headers)).toEqual([]);
    });

    it.each([
        [
            '401 sin token',
            401,
            (app: ReturnType<typeof createCorsApp>) => request(app).get('/api/v1/me'),
        ],
        [
            '403 sin token anti-CSRF',
            403,
            (app: ReturnType<typeof createCorsApp>) =>
                request(app).post('/api/v1/me').set('Cookie', 'token_acceso=x'),
        ],
        [
            '404 fuera de /api/v1',
            404,
            (app: ReturnType<typeof createCorsApp>) => request(app).get('/api/no-existe'),
        ],
        [
            '400 por JSON roto',
            400,
            (app: ReturnType<typeof createCorsApp>) =>
                request(app).post('/api/v1/me').set('Content-Type', 'application/json').send('{'),
        ],
        [
            '413 por cuerpo grande',
            413,
            (app: ReturnType<typeof createCorsApp>) =>
                request(app).post('/api/v1/me').send({ relleno: 'a'.repeat(200_000) }),
        ],
        [
            '415 por tipo no admitido',
            415,
            (app: ReturnType<typeof createCorsApp>) =>
                request(app).post('/api/v1/me').set('Content-Type', 'text/plain').send('hola'),
        ],
    ])('la respuesta de error %s también lleva el permiso', async (_caso, estado, pedir) => {
        const res = await pedir(createCorsApp(AUTORIZADO)).set('Origin', AUTORIZADO);

        expect(res.status).toBe(estado);
        expect(res.headers['access-control-allow-origin']).toBe(AUTORIZADO);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
    });

    it.each(['/api/v1/me', '/api/v1/no-existe', '/API/v1/me', '/api/health'])(
        'responde 204 sin autenticar a la consulta previa autorizada de %s',
        async (ruta) => {
            const res = await request(createCorsApp(AUTORIZADO))
                .options(ruta)
                .set('Origin', AUTORIZADO)
                .set('Access-Control-Request-Method', 'POST');

            expect(res.status).toBe(204);
            expect(res.headers['access-control-allow-origin']).toBe(AUTORIZADO);
            expect(res.headers['access-control-allow-headers']).toBe('Content-Type,x-csrf-token');
        },
    );

    it('trata la consulta previa de otro origen como cualquier petición sin token', async () => {
        const res = await request(createCorsApp(AUTORIZADO))
            .options('/api/v1/me')
            .set('Origin', OTRO)
            .set('Access-Control-Request-Method', 'POST');

        expect(res.status).toBe(401);
        expect(res.body.codigo).toBe('NO_AUTENTICADO');
        expect(listCorsHeaders(res.headers)).toEqual([]);
    });

    it('registra la consulta previa en el registro técnico', async () => {
        const capturado = createCapturedLogger();

        await request(createCorsApp(AUTORIZADO, capturado.logger)).options('/api/v1/me').set('Origin', AUTORIZADO);

        expect(capturado.lineas).toEqual([
            expect.objectContaining({ metodo: 'OPTIONS', ruta: '/api/v1/me', estado: 204 }),
        ]);
    });

    it('sin origen configurado no envía ninguna cabecera CORS ni cambia la consulta previa', async () => {
        const app = createCorsApp();

        const lectura = await request(app).get('/api/health').set('Origin', AUTORIZADO);
        const previa = await request(app).options('/api/v1/me').set('Origin', AUTORIZADO);

        expect(lectura.status).toBe(200);
        expect(listCorsHeaders(lectura.headers)).toEqual([]);
        expect(lectura.headers.vary).toBeUndefined();
        expect(previa.status).toBe(401);
        expect(listCorsHeaders(previa.headers)).toEqual([]);
    });

    it.each(['/', '/clientes', '/assets/app-abc123.js'])(
        'no agrega cabeceras CORS a la web compilada (%s)',
        async (ruta) => {
            for (const origen of [AUTORIZADO, OTRO]) {
                const res = await request(createCorsApp(AUTORIZADO)).get(ruta).set('Origin', origen);

                expect(res.status, origen).toBe(200);
                expect(listCorsHeaders(res.headers), origen).toEqual([]);
                expect(res.headers.vary, origen).toBeUndefined();
            }
        },
    );
});
