import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type { Request, RequestHandler, Response } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createCapturedLogger } from '../../test-utils/log-capture.js';

const INDEX_HTML = '<!doctype html><title>Edwar Motos</title><div id="root"></div>';
const CACHE_LARGA = 'public, max-age=31536000, immutable';

let createApp: typeof import('../../app.js').createApp;
let createWebStatic: typeof import('../web-static.js').createWebStatic;
let webRoot: string;
let emptyRoot: string;

const healthChecks = { postgresql: async () => {}, mongodb: async () => {} };

/**
 * Crea la aplicación con la web de la carpeta indicada y sin bases de datos reales.
 *
 * @param root - Carpeta con la web compilada.
 * @returns La aplicación Express.
 */
function createWebApp(root: string) {
    return createApp({ webRoot: root, healthChecks, logger: createCapturedLogger().logger });
}

beforeAll(async () => {
    // env.ts solo exige que existan: estas pruebas no abren ninguna conexión
    process.env.DATABASE_URL ??= 'postgresql://usuario:clave@localhost:5433/edwar';
    process.env.MONGODB_URI ??= 'mongodb://localhost:27017/edwar?replicaSet=rs0';
    ({ createApp } = await import('../../app.js'));
    ({ createWebStatic } = await import('../web-static.js'));

    webRoot = await mkdtemp(path.join(tmpdir(), 'web-static-'));
    emptyRoot = await mkdtemp(path.join(tmpdir(), 'web-static-vacia-'));
    await mkdir(path.join(webRoot, 'assets'));
    await writeFile(path.join(webRoot, 'index.html'), INDEX_HTML);
    await writeFile(path.join(webRoot, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await writeFile(path.join(webRoot, 'assets', 'app-abc123.js'), 'console.log("web")');
});

afterAll(async () => {
    const { disconnectPrisma } = await import('../../db/prisma.js');
    await disconnectPrisma();
    await rm(webRoot, { recursive: true, force: true });
    await rm(emptyRoot, { recursive: true, force: true });
});

describe('createWebStatic', () => {
    it('devuelve null si la carpeta no tiene index.html', () => {
        expect(createWebStatic(emptyRoot)).toBeNull();
        expect(createWebStatic(path.join(emptyRoot, 'no-existe'))).toBeNull();
    });

    it('devuelve los middlewares (archivos, respaldo y errores) si la carpeta tiene index.html', () => {
        expect(createWebStatic(webRoot)).toHaveLength(3);
    });
});

describe('web compilada servida por la API', () => {
    it('responde index.html en la raíz, sin caché larga', async () => {
        const res = await request(createWebApp(webRoot)).get('/');

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/text\/html/);
        expect(res.headers['cache-control']).toBe('no-cache');
        expect(res.text).toBe(INDEX_HTML);
    });

    it('responde index.html en una ruta de la SPA, también anidada', async () => {
        for (const ruta of ['/clientes', '/clientes/1/editar?x=1', '/ordenes%20raras']) {
            const res = await request(createWebApp(webRoot)).get(ruta);

            expect(res.status, ruta).toBe(200);
            expect(res.text, ruta).toBe(INDEX_HTML);
            expect(res.headers['cache-control'], ruta).toBe('no-cache');
        }
    });

    it('sirve los archivos de assets/ con caché de un año', async () => {
        const res = await request(createWebApp(webRoot)).get('/assets/app-abc123.js');

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/javascript/);
        expect(res.headers['cache-control']).toBe(CACHE_LARGA);
    });

    it('sirve el resto de archivos con no-cache', async () => {
        const res = await request(createWebApp(webRoot)).get('/favicon.svg');

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/svg/);
        expect(res.headers['cache-control']).toBe('no-cache');
    });

    it('responde 404 a un archivo de assets/ que no existe, en lugar de index.html', async () => {
        for (const ruta of ['/assets/falta-def456.js', '/assets/', '/Assets/falta.js']) {
            const res = await request(createWebApp(webRoot)).get(ruta);

            expect(res.status, ruta).toBe(404);
            expect(res.text, ruta).not.toContain('Edwar Motos');
        }
    });

    it('atiende HEAD como GET, sin cuerpo', async () => {
        const res = await request(createWebApp(webRoot)).head('/clientes/1');

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/text\/html/);
        expect(res.text).toBeUndefined();
    });

    it('no responde index.html a métodos que no son GET ni HEAD', async () => {
        const res = await request(createWebApp(webRoot)).post('/clientes').send({});

        expect(res.status).toBe(404);
        expect(res.text).not.toContain('Edwar Motos');
    });

    it('con la web servida, un JSON roto en /api sigue dando 400 VALIDACION en JSON (no un 400 vacío)', async () => {
        const res = await request(createWebApp(webRoot))
            .post('/api/v1/cualquiera')
            .set('Content-Type', 'application/json')
            .send('{"nombre": ');

        expect(res.status).toBe(400);
        expect(res.headers['content-type']).toMatch(/application\/json/);
        expect(res.body).toEqual({
            codigo: 'VALIDACION',
            mensaje: expect.any(String),
            errores: [{ campo: 'cuerpo', mensaje: expect.any(String) }],
        });
    });

    it('con la web servida, una codificación de contenido no admitida en /api sigue dando 415 en JSON', async () => {
        const res = await request(createWebApp(webRoot))
            .post('/api/v1/cualquiera')
            .set('Content-Type', 'application/json')
            .set('Content-Encoding', 'compress')
            .send('{}');

        expect(res.status).toBe(415);
        expect(res.body.codigo).toBe('TIPO_NO_SOPORTADO');
    });

    it('con la web servida, un JSON roto fuera de /api también sale en el formato uniforme', async () => {
        const res = await request(createWebApp(webRoot))
            .post('/clientes')
            .set('Content-Type', 'application/json')
            .send('{"nombre": ');

        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('VALIDACION');
    });

    it('mantiene /api/health', async () => {
        const res = await request(createWebApp(webRoot)).get('/api/health');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ estado: 'ok', servicios: { postgresql: 'ok', mongodb: 'ok' } });
    });

    it('mantiene el 404 JSON de /api, sin distinguir mayúsculas', async () => {
        for (const ruta of ['/api/no-existe', '/api', '/API/no-existe']) {
            const res = await request(createWebApp(webRoot)).get(ruta);

            expect(res.status, ruta).toBe(404);
            expect(res.body, ruta).toEqual({
                codigo: 'NO_ENCONTRADO',
                mensaje: 'La ruta solicitada no existe.',
            });
        }
    });

    it('responde 401 JSON, no la web, en /api/v1 sin token, sin distinguir mayúsculas', async () => {
        for (const ruta of ['/api/v1/no-existe', '/API/v1/no-existe', '/api/v1']) {
            const res = await request(createWebApp(webRoot)).get(ruta);

            expect(res.status, ruta).toBe(401);
            expect(res.body.codigo, ruta).toBe('NO_AUTENTICADO');
        }
    });

    it('sin web compilada, una ruta ajena a /api da el 404 por defecto de Express', async () => {
        const res = await request(createWebApp(emptyRoot)).get('/clientes');

        expect(res.status).toBe(404);
        expect(res.headers['content-type']).toMatch(/text\/html/);
        expect(res.text).not.toContain('Edwar Motos');
    });
});

describe('respaldo a index.html: fallos del envío', () => {
    /**
     * Ejecuta el respaldo a `index.html` con una petición GET simulada y un `sendFile` que
     * termina con el error indicado.
     *
     * @param error - Error con el que termina `sendFile`, o `undefined` si sale bien.
     * @returns El `next` simulado, para ver con qué se llamó.
     */
    function runIndexFallback(error?: NodeJS.ErrnoException) {
        const sendIndexHtml = createWebStatic(webRoot)![1] as RequestHandler;
        const next = vi.fn();
        const res = {
            sendFile: vi.fn((_ruta: string, _opciones: unknown, callback: (error?: Error) => void) =>
                callback(error),
            ),
        };

        sendIndexHtml({ method: 'GET', path: '/clientes' } as Request, res as unknown as Response, next);

        expect(res.sendFile).toHaveBeenCalledOnce();
        return next;
    }

    /**
     * Crea un error del sistema con su código, como los de `res.sendFile`.
     *
     * @param code - Código del error (`ECONNABORTED`, `ENOENT`...).
     * @returns El error.
     */
    function createErrnoError(code: string): NodeJS.ErrnoException {
        return Object.assign(new Error(code), { code });
    }

    it('no hace nada si el envío sale bien', () => {
        expect(runIndexFallback()).not.toHaveBeenCalled();
    });

    it.each(['ECONNABORTED', 'ECANCELED'])('ignora %s: el cliente cerró la conexión', (code) => {
        expect(runIndexFallback(createErrnoError(code))).not.toHaveBeenCalled();
    });

    it('pasa al 404 por defecto si index.html ya no existe', () => {
        expect(runIndexFallback(createErrnoError('ENOENT'))).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it('responde un 4xx del envío (416) con su estado y sus cabeceras, sin pasar por el manejador', () => {
        const sendIndexHtml = createWebStatic(webRoot)![1] as RequestHandler;
        const next = vi.fn();
        const res = {
            headersSent: false,
            removeHeader: vi.fn(),
            setHeader: vi.fn(),
            status: vi.fn(),
            end: vi.fn(),
            sendFile: vi.fn((_ruta: string, _opciones: unknown, callback: (error?: Error) => void) =>
                callback(Object.assign(new Error('rango'), { status: 416, headers: { 'Content-Range': 'bytes */10' } })),
            ),
        };

        sendIndexHtml({ method: 'GET', path: '/clientes' } as Request, res as unknown as Response, next);

        expect(res.status).toHaveBeenCalledWith(416);
        expect(res.setHeader).toHaveBeenCalledWith('Content-Range', 'bytes */10');
        expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-cache');
        expect(res.end).toHaveBeenCalledOnce();
        expect(next).not.toHaveBeenCalled();
    });

    it('si la respuesta ya empezó, un 4xx del envío solo la termina', () => {
        const sendIndexHtml = createWebStatic(webRoot)![1] as RequestHandler;
        const res = {
            headersSent: true,
            setHeader: vi.fn(),
            status: vi.fn(),
            end: vi.fn(),
            sendFile: vi.fn((_ruta: string, _opciones: unknown, callback: (error?: Error) => void) =>
                callback(Object.assign(new Error('rango'), { status: 412 })),
            ),
        };

        sendIndexHtml({ method: 'GET', path: '/clientes' } as Request, res as unknown as Response, vi.fn());

        expect(res.status).not.toHaveBeenCalled();
        expect(res.end).toHaveBeenCalledOnce();
    });

    it('el manejador de errores estáticos deja pasar lo que no es un 4xx del envío', () => {
        const respondStaticError = createWebStatic(webRoot)![2] as unknown as (
            error: unknown,
            req: Request,
            res: Response,
            next: (error?: unknown) => void,
        ) => void;
        const next = vi.fn();
        const fallo = Object.assign(new Error('disco'), { status: 500 });

        respondStaticError(fallo, {} as Request, {} as Response, next);
        respondStaticError(null, {} as Request, {} as Response, next);

        expect(next).toHaveBeenNthCalledWith(1, fallo);
        expect(next).toHaveBeenNthCalledWith(2, null);
    });

    it('el manejador de errores estáticos deja pasar un 4xx que no lanzó express.static', () => {
        const respondStaticError = createWebStatic(webRoot)![2] as unknown as (
            error: unknown,
            req: Request,
            res: Response,
            next: (error?: unknown) => void,
        ) => void;
        const next = vi.fn();
        const res = { status: vi.fn(), end: vi.fn() } as unknown as Response;
        const jsonRoto = Object.assign(new SyntaxError('JSON'), { status: 400, type: 'entity.parse.failed' });

        respondStaticError(jsonRoto, {} as Request, res, next);

        expect(next).toHaveBeenCalledExactlyOnceWith(jsonRoto);
        expect(res.status).not.toHaveBeenCalled();
    });

    it('pasa al manejador de errores cualquier otro fallo del envío', () => {
        const error = createErrnoError('EACCES');

        expect(runIndexFallback(error)).toHaveBeenCalledExactlyOnceWith(error);
    });

    it('responde 404 y no 500 si index.html se borra con la API en marcha', async () => {
        const root = await mkdtemp(path.join(tmpdir(), 'web-static-borrada-'));
        try {
            await writeFile(path.join(root, 'index.html'), INDEX_HTML);
            const app = createWebApp(root);
            await rm(path.join(root, 'index.html'));

            const res = await request(app).get('/clientes');

            expect(res.status).toBe(404);
            expect(res.text).not.toContain('Edwar Motos');
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
});

describe('web servida por la API: peticiones condicionales inválidas y carpetas poco comunes', () => {
    it('Range no satisfacible sobre un asset da 416 con Content-Range, sin caché ni cuerpo de error', async () => {
        const res = await request(createWebApp(webRoot)).get('/assets/app-abc123.js').set('Range', 'bytes=9999-');

        expect(res.status).toBe(416);
        expect(res.headers['content-range']).toBe('bytes */18');
        expect(res.headers['cache-control']).toBe('no-cache');
        expect(res.headers['cache-control']).not.toContain('immutable');
        expect(res.text).toBe('');
    });

    it('Range no satisfacible sobre una ruta de la SPA da 416', async () => {
        const res = await request(createWebApp(webRoot)).get('/clientes').set('Range', 'bytes=9999-');

        expect(res.status).toBe(416);
        expect(res.headers['content-range']).toMatch(/^bytes \*\/\d+$/);
        expect(res.headers['cache-control']).toBe('no-cache');
    });

    it('If-Match que no coincide da 412', async () => {
        const res = await request(createWebApp(webRoot)).get('/clientes').set('If-Match', '"x"');

        expect(res.status).toBe(412);
        expect(res.headers['cache-control']).toBe('no-cache');
    });

    it('un Range válido sigue dando 206', async () => {
        const res = await request(createWebApp(webRoot)).get('/assets/app-abc123.js').set('Range', 'bytes=0-3');

        expect(res.status).toBe(206);
        expect(res.text).toBe('cons');
    });

    it('sirve la web con un webRoot relativo', async () => {
        const relativo = path.join(path.relative(process.cwd(), await mkdtemp(path.join(tmpdir(), 'web-rel-'))));
        // En Windows, otra unidad no tiene ruta relativa: entonces ya es absoluta y la prueba no aplica
        if (path.isAbsolute(relativo)) {
            return;
        }
        try {
            await writeFile(path.join(relativo, 'index.html'), INDEX_HTML);

            const res = await request(createWebApp(relativo)).get('/clientes');

            expect(res.status).toBe(200);
            expect(res.text).toBe(INDEX_HTML);
        } finally {
            await rm(relativo, { recursive: true, force: true });
        }
    });

    it('sirve la web aunque esté bajo una carpeta que empieza por punto', async () => {
        const base = await mkdtemp(path.join(tmpdir(), 'web-oculta-'));
        const root = path.join(base, '.oculta', 'public');
        try {
            await mkdir(path.join(root, 'assets'), { recursive: true });
            await writeFile(path.join(root, 'index.html'), INDEX_HTML);
            await writeFile(path.join(root, 'assets', 'app-abc123.js'), 'js');

            const app = createWebApp(root);

            expect((await request(app).get('/clientes')).status).toBe(200);
            expect((await request(app).get('/assets/app-abc123.js')).status).toBe(200);
        } finally {
            await rm(base, { recursive: true, force: true });
        }
    });

    it('no sirve la web si index.html es una carpeta', async () => {
        const root = await mkdtemp(path.join(tmpdir(), 'web-index-carpeta-'));
        try {
            await mkdir(path.join(root, 'index.html'));

            expect(createWebStatic(root)).toBeNull();
            expect((await request(createWebApp(root)).get('/clientes')).status).toBe(404);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
});
