import {
    COOKIE_TOKEN_ACCESO,
    COOKIE_TOKEN_CSRF,
    COOKIE_TOKEN_RENOVACION,
    ENCABEZADO_CSRF,
    MENSAJE_CSRF_INVALIDO,
} from '@edwar-motos/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createCapturedLogger } from '../../../test-utils/log-capture.js';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../../test-utils/postgres.js';
import { createTestCsrfToken, createTestSession, createTestUser } from '../../../test-utils/sesiones.js';

let url: string;
let prisma: typeof import('../../../db/prisma.js').prisma;
let disconnectPrisma: typeof import('../../../db/prisma.js').disconnectPrisma;
let createApp: typeof import('../../../app.js').createApp;
let signAccessToken: typeof import('../token-acceso.js').signAccessToken;

beforeAll(async () => {
    url = await createMigratedTestDatabase();
    // La instancia única de Prisma se importa ya apuntando a la base temporal
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
    ({ prisma, disconnectPrisma } = await import('../../../db/prisma.js'));
    ({ createApp } = await import('../../../app.js'));
    ({ signAccessToken } = await import('../token-acceso.js'));
}, 30_000);

afterAll(async () => {
    await disconnectPrisma?.();
    if (url) {
        await dropPostgresTestDatabase(url);
    }
    vi.unstubAllEnvs();
}, 30_000);

/**
 * Arma la aplicación completa con una ruta pública y una protegida, y un registro técnico en memoria.
 * El controlador de la ruta protegida es un espía: representa la operación que no debe ejecutarse sin token.
 *
 * @returns La aplicación, el espía del controlador protegido y el registro capturado.
 */
function buildApp() {
    const controlador = vi.fn();
    const captura = createCapturedLogger();
    const app = createApp({
        logger: captura.logger,
        healthChecks: { postgresql: async () => {}, mongodb: async () => {} },
        extraPublicRoutes: (router) => {
            router.get('/publica', (_req, res) => {
                res.json({ publica: true });
            });
            router.post('/publica-con-cookies', (_req, res) => {
                res.status(201).json({ publica: true });
            });
        },
        extraProtectedRoutes: (router) => {
            router.get('/protegida', (_req, res) => {
                controlador();
                res.json({ protegida: true });
            });
            router.post('/protegida', (_req, res) => {
                controlador();
                res.status(201).json({ creada: true });
            });
        },
    });
    return { app, controlador, captura };
}

/**
 * Crea un usuario con una sesión activa, firma el token de esa sesión y crea el token anti-CSRF de la sesión.
 *
 * @returns Los ids, el token, el valor del encabezado `Cookie` con el token de acceso (`cookie`) y con él y la
 *   cookie anti-CSRF (`cookieConCsrf`), y el token anti-CSRF para el encabezado.
 */
async function createAuthenticatedCookie() {
    const usuarioId = await createTestUser(prisma);
    const sesionId = await createTestSession(prisma, usuarioId);
    const token = await signAccessToken({ usuarioId, sesionId });
    const csrf = await createTestCsrfToken(sesionId);
    const cookie = `${COOKIE_TOKEN_ACCESO}=${token}`;
    return { usuarioId, sesionId, token, csrf, cookie, cookieConCsrf: `${cookie}; ${COOKIE_TOKEN_CSRF}=${csrf}` };
}

describe('rutas protegidas de /api/v1', () => {
    it('una ruta agregada sin declararla pública nace protegida: sin token responde 401', async () => {
        const { app, controlador } = buildApp();

        const get = await request(app).get('/api/v1/protegida');
        const post = await request(app).post('/api/v1/protegida').send({ x: 1 });

        expect(get.status).toBe(401);
        expect(post.status).toBe(401);
        expect(get.body.codigo).toBe('NO_AUTENTICADO');
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con un token válido la operación se ejecuta', async () => {
        const { app, controlador } = buildApp();
        const { cookie, cookieConCsrf, csrf } = await createAuthenticatedCookie();

        const get = await request(app).get('/api/v1/protegida').set('Cookie', cookie);
        const post = await request(app)
            .post('/api/v1/protegida')
            .set('Cookie', cookieConCsrf)
            .set(ENCABEZADO_CSRF, csrf)
            .send({ x: 1 });

        expect(get.status).toBe(200);
        expect(get.body).toEqual({ protegida: true });
        expect(post.status).toBe(201);
        expect(controlador).toHaveBeenCalledTimes(2);
    });

    it('con un token vencido responde 401 sin ejecutar la operación', async () => {
        const { app, controlador } = buildApp();
        const usuarioId = await createTestUser(prisma);
        const sesionId = await createTestSession(prisma, usuarioId);
        const token = await signAccessToken({ usuarioId, sesionId }, new Date(Date.now() - 16 * 60 * 1000));

        const res = await request(app).get('/api/v1/protegida').set('Cookie', `${COOKIE_TOKEN_ACCESO}=${token}`);

        expect(res.status).toBe(401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('una ruta inexistente de /api/v1 responde 404 con un token válido y 401 sin él', async () => {
        const { app } = buildApp();
        const { cookie } = await createAuthenticatedCookie();

        const conToken = await request(app).get('/api/v1/no-existe').set('Cookie', cookie);
        const sinToken = await request(app).get('/api/v1/no-existe');

        expect(conToken.status).toBe(404);
        expect(conToken.body).toEqual({ codigo: 'NO_ENCONTRADO', mensaje: 'La ruta solicitada no existe.' });
        expect(sinToken.status).toBe(401);
    });
});

describe('rutas públicas', () => {
    it('una ruta de extraPublicRoutes responde sin token', async () => {
        const { app } = buildApp();

        const res = await request(app).get('/api/v1/publica');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ publica: true });
    });

    it('una ruta pública no exige nada aunque llegue un token inválido', async () => {
        const { app } = buildApp();

        const res = await request(app).get('/api/v1/publica').set('Cookie', `${COOKIE_TOKEN_ACCESO}=basura`);

        expect(res.status).toBe(200);
    });

    it('GET /api/health responde sin token', async () => {
        const { app } = buildApp();

        const res = await request(app).get('/api/health');

        expect(res.status).toBe(200);
        expect(res.body.estado).toBe('ok');
    });
});

describe('registro técnico de una petición autenticada', () => {
    it('lleva el id del usuario y ninguna línea contiene el token', async () => {
        const { app, captura } = buildApp();
        const { usuarioId, token, cookie } = await createAuthenticatedCookie();

        await request(app).get('/api/v1/protegida').set('Cookie', cookie);

        expect(captura.lineas).toHaveLength(1);
        expect(captura.lineas[0]).toMatchObject({ ruta: '/api/v1/protegida', estado: 200, usuarioId });
        expect(JSON.stringify(captura.lineas)).not.toContain(token);
        expect(JSON.stringify(captura.lineas)).not.toContain(COOKIE_TOKEN_ACCESO);
    });

    it('una petición rechazada con 401 queda con usuarioId nulo y sin el token', async () => {
        const { app, captura } = buildApp();

        await request(app).get('/api/v1/protegida').set('Cookie', `${COOKIE_TOKEN_ACCESO}=token-secreto-falso`);

        expect(captura.lineas[0]).toMatchObject({ estado: 401, usuarioId: null });
        expect(JSON.stringify(captura.lineas)).not.toContain('token-secreto-falso');
    });
});

describe('protección CSRF de /api/v1 (HT-11)', () => {
    const CUERPO_403 = { codigo: 'CSRF_INVALIDO', mensaje: MENSAJE_CSRF_INVALIDO };

    it('una ruta protegida que modifica datos, con token de acceso válido y sin token anti-CSRF, responde 403', async () => {
        const { app, controlador } = buildApp();
        const { cookie } = await createAuthenticatedCookie();

        const res = await request(app).post('/api/v1/protegida').set('Cookie', cookie).send({ x: 1 });

        expect(res.status).toBe(403);
        expect(res.body).toEqual(CUERPO_403);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con el token anti-CSRF válido de su sesión, la operación se ejecuta', async () => {
        const { app, controlador } = buildApp();
        const { cookieConCsrf, csrf } = await createAuthenticatedCookie();

        const res = await request(app).post('/api/v1/protegida').set('Cookie', cookieConCsrf).set(ENCABEZADO_CSRF, csrf);

        expect(res.status).toBe(201);
        expect(controlador).toHaveBeenCalledTimes(1);
    });

    it('con el token anti-CSRF de otra sesión responde 403', async () => {
        const { app, controlador } = buildApp();
        const { cookie } = await createAuthenticatedCookie();
        const otro = await createAuthenticatedCookie();

        const res = await request(app)
            .post('/api/v1/protegida')
            .set('Cookie', `${cookie}; ${COOKIE_TOKEN_CSRF}=${otro.csrf}`)
            .set(ENCABEZADO_CSRF, otro.csrf);

        expect(res.status).toBe(403);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('sin cookies de autenticación responde 401, no 403', async () => {
        const { app } = buildApp();

        const res = await request(app).post('/api/v1/protegida').send({ x: 1 });

        expect(res.status).toBe(401);
        expect(res.body.codigo).toBe('NO_AUTENTICADO');
    });

    it('con el token de acceso alterado y el token anti-CSRF válido sigue la autenticación: 401', async () => {
        const { app } = buildApp();
        const { token, csrf } = await createAuthenticatedCookie();

        const res = await request(app)
            .post('/api/v1/protegida')
            .set('Cookie', `${COOKIE_TOKEN_ACCESO}=${token}x; ${COOKIE_TOKEN_CSRF}=${csrf}`)
            .set(ENCABEZADO_CSRF, csrf);

        expect(res.status).toBe(401);
        expect(res.body.codigo).toBe('NO_AUTENTICADO');
    });

    it('con el token de acceso alterado y sin token anti-CSRF responde 403 antes que 401', async () => {
        const { app } = buildApp();
        const { token } = await createAuthenticatedCookie();

        const res = await request(app).post('/api/v1/protegida').set('Cookie', `${COOKIE_TOKEN_ACCESO}=${token}x`);

        expect(res.status).toBe(403);
    });

    it('una ruta pública que modifica datos y usa la cookie de renovación exige el token anti-CSRF', async () => {
        const { app } = buildApp();
        const { csrf } = await createAuthenticatedCookie();

        const sin = await request(app).post('/api/v1/publica-con-cookies').set('Cookie', `${COOKIE_TOKEN_RENOVACION}=r`);
        const con = await request(app)
            .post('/api/v1/publica-con-cookies')
            .set('Cookie', `${COOKIE_TOKEN_RENOVACION}=r; ${COOKIE_TOKEN_CSRF}=${csrf}`)
            .set(ENCABEZADO_CSRF, csrf);
        const sinCookies = await request(app).post('/api/v1/publica-con-cookies');

        expect(sin.status).toBe(403);
        expect(sin.body).toEqual(CUERPO_403);
        expect(con.status).toBe(201);
        expect(sinCookies.status).toBe(201);
    });

    it('las peticiones de lectura con cookies no necesitan el token anti-CSRF', async () => {
        const { app } = buildApp();
        const { cookie } = await createAuthenticatedCookie();

        const res = await request(app).get('/api/v1/protegida').set('Cookie', cookie);

        expect(res.status).toBe(200);
    });

    it('el rechazo no deja ningún token en el registro técnico y queda con usuarioId nulo', async () => {
        const { app, captura } = buildApp();
        const { token, csrf } = await createAuthenticatedCookie();

        await request(app).post('/api/v1/protegida').set('Cookie', `${COOKIE_TOKEN_ACCESO}=${token}`).set(ENCABEZADO_CSRF, csrf);

        expect(captura.lineas[0]).toMatchObject({ estado: 403, usuarioId: null });
        expect(captura.texto).not.toContain(token);
        expect(captura.texto).not.toContain(csrf);
    });

    it('una petición aceptada con token anti-CSRF no deja tokens en el registro técnico', async () => {
        const { app, captura } = buildApp();
        const { token, csrf, cookieConCsrf, usuarioId } = await createAuthenticatedCookie();

        await request(app).post('/api/v1/protegida').set('Cookie', cookieConCsrf).set(ENCABEZADO_CSRF, csrf);

        expect(captura.lineas[0]).toMatchObject({ estado: 201, usuarioId });
        expect(captura.texto).not.toContain(token);
        expect(captura.texto).not.toContain(csrf);
    });
});
