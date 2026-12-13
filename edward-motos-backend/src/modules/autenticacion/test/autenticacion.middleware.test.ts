import { COOKIE_TOKEN_ACCESO, MENSAJE_NO_AUTENTICADO, respuestaErrorSchema } from '@edwar-motos/shared';
import express, { type Response } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createCapturedLogger } from '../../../test-utils/log-capture.js';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../../test-utils/postgres.js';
import { createTestSession, createTestUser } from '../../../test-utils/sesiones.js';

let url: string;
let prisma: typeof import('../../../db/prisma.js').prisma;
let disconnectPrisma: typeof import('../../../db/prisma.js').disconnectPrisma;
let signAccessToken: typeof import('../token-acceso.js').signAccessToken;
let getAuthenticatedUser: typeof import('../autenticacion.middleware.js').getAuthenticatedUser;
let requireAuth: typeof import('../autenticacion.middleware.js').requireAuth;
let createErrorHandler: typeof import('../../../errors/error-handler.js').createErrorHandler;
let validateRequest: typeof import('../../../http/validate.js').validateRequest;

beforeAll(async () => {
    url = await createMigratedTestDatabase();
    // La instancia única de Prisma se importa ya apuntando a la base temporal
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
    ({ prisma, disconnectPrisma } = await import('../../../db/prisma.js'));
    ({ signAccessToken } = await import('../token-acceso.js'));
    ({ getAuthenticatedUser, requireAuth } = await import('../autenticacion.middleware.js'));
    ({ createErrorHandler } = await import('../../../errors/error-handler.js'));
    ({ validateRequest } = await import('../../../http/validate.js'));
}, 30_000);

afterAll(async () => {
    await disconnectPrisma?.();
    if (url) {
        await dropPostgresTestDatabase(url);
    }
    vi.unstubAllEnvs();
}, 30_000);

/**
 * Arma una aplicación mínima con una ruta protegida `GET /protegida` y un `POST /protegida` con validación,
 * ambas detrás de `requireAuth`. El controlador es un espía: representa la operación que no debe ejecutarse
 * si la petición no está autenticada.
 *
 * @returns La aplicación y el espía del controlador.
 */
function buildApp() {
    const controlador = vi.fn((_req: unknown, res: Response) => {
        res.json(getAuthenticatedUser(res));
    });
    const app = express();
    app.use(express.json());
    app.get('/protegida', requireAuth, controlador);
    app.post(
        '/protegida',
        requireAuth,
        validateRequest({ body: z.strictObject({ nombre: z.string().min(3) }) }),
        controlador,
    );
    app.get('/sin-autenticar', controlador);
    app.use(createErrorHandler(createCapturedLogger().logger));
    return { app, controlador };
}

/**
 * Arma el valor del encabezado `Cookie` con el token de acceso.
 *
 * @param token - Valor del token.
 * @returns Por ejemplo `token_acceso=eyJ...`.
 */
function withAccessCookie(token: string): string {
    return `${COOKIE_TOKEN_ACCESO}=${token}`;
}

/**
 * Crea un usuario con una sesión activa y firma el token de esa sesión.
 *
 * @returns Los ids y el token.
 */
async function createAuthenticatedSession() {
    const usuarioId = await createTestUser(prisma);
    const sesionId = await createTestSession(prisma, usuarioId);
    const token = await signAccessToken({ usuarioId, sesionId });
    return { usuarioId, sesionId, token };
}

const CUERPO_401 = { codigo: 'NO_AUTENTICADO', mensaje: MENSAJE_NO_AUTENTICADO };

describe('requireAuth con un token válido', () => {
    it('acepta la petición y el controlador conoce al usuario y la sesión', async () => {
        const { app, controlador } = buildApp();
        const { usuarioId, sesionId, token } = await createAuthenticatedSession();

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(token));

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ usuarioId, sesionId });
        expect(controlador).toHaveBeenCalledTimes(1);
    });

    it('acepta el token entre otras cookies', async () => {
        const { app } = buildApp();
        const { usuarioId, token } = await createAuthenticatedSession();

        const res = await request(app)
            .get('/protegida')
            .set('Cookie', `tema=oscuro; ${withAccessCookie(token)}; otra=1`);

        expect(res.status).toBe(200);
        expect(res.body.usuarioId).toBe(usuarioId);
    });

    it('acepta el token de un usuario inactivo mientras su sesión siga activa', async () => {
        const { app } = buildApp();
        const usuarioId = await createTestUser(prisma, { estado: 'INACTIVO' });
        const sesionId = await createTestSession(prisma, usuarioId);
        const token = await signAccessToken({ usuarioId, sesionId });

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(token));

        expect(res.status).toBe(200);
    });

    it('cuenta la primera cookie si el token viene repetido', async () => {
        const { app } = buildApp();
        const { token } = await createAuthenticatedSession();

        const valida = await request(app)
            .get('/protegida')
            .set('Cookie', `${withAccessCookie(token)}; ${withAccessCookie('basura')}`);
        const invalida = await request(app)
            .get('/protegida')
            .set('Cookie', `${withAccessCookie('basura')}; ${withAccessCookie(token)}`);

        expect(valida.status).toBe(200);
        expect(invalida.status).toBe(401);
    });
});

describe('requireAuth rechaza con 401 sin ejecutar la operación', () => {
    it('sin ninguna cookie', async () => {
        const { app, controlador } = buildApp();

        const res = await request(app).get('/protegida');

        expect(res.status).toBe(401);
        expect(res.body).toEqual(CUERPO_401);
        expect(respuestaErrorSchema.safeParse(res.body).success).toBe(true);
        expect(controlador).not.toHaveBeenCalled();
    });

    it.each([
        ['vacía', `${COOKIE_TOKEN_ACCESO}=`],
        ['con texto que no es un token', withAccessCookie('esto-no-es-un-token')],
        ['solo con otras cookies', 'tema=oscuro; otra=1'],
        ['con un nombre distinto', 'token=algo'],
    ])('con la cookie %s', async (_nombre, cookie) => {
        const { app, controlador } = buildApp();

        const res = await request(app).get('/protegida').set('Cookie', cookie);

        expect(res.status).toBe(401);
        expect(res.body).toEqual(CUERPO_401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con un token válido en el encabezado Authorization pero sin cookie', async () => {
        const { app, controlador } = buildApp();
        const { token } = await createAuthenticatedSession();

        const res = await request(app).get('/protegida').set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con un token firmado con otra clave', async () => {
        const { app, controlador } = buildApp();
        const { SignJWT } = await import('jose');
        const { usuarioId, sesionId } = await createAuthenticatedSession();
        const token = await new SignJWT({ sid: sesionId })
            .setProtectedHeader({ alg: 'HS256' })
            .setSubject(String(usuarioId))
            .setIssuedAt()
            .setExpirationTime('15m')
            .sign(new TextEncoder().encode('otra-clave-distinta-'.repeat(3)));

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(token));

        expect(res.status).toBe(401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con un token alterado después de firmarse', async () => {
        const { app, controlador } = buildApp();
        const { token } = await createAuthenticatedSession();
        const [cabecera, , firma] = token.split('.') as [string, string, string];
        const alterado = [cabecera, Buffer.from('{"sub":"1","sid":1}').toString('base64url'), firma].join('.');

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(alterado));

        expect(res.status).toBe(401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con un token de más de 15 minutos', async () => {
        const { app, controlador } = buildApp();
        const usuarioId = await createTestUser(prisma);
        const sesionId = await createTestSession(prisma, usuarioId);
        const token = await signAccessToken({ usuarioId, sesionId }, new Date(Date.now() - 15 * 60 * 1000 - 1000));

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(token));

        expect(res.status).toBe(401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con un token sin firma (alg none)', async () => {
        const { app, controlador } = buildApp();
        const { usuarioId, sesionId } = await createAuthenticatedSession();
        const iat = Math.floor(Date.now() / 1000);
        const parte = (valor: unknown) => Buffer.from(JSON.stringify(valor)).toString('base64url');
        const sinFirma = `${parte({ alg: 'none', typ: 'JWT' })}.${parte({ sub: String(usuarioId), sid: sesionId, iat, exp: iat + 900 })}.`;

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(sinFirma));

        expect(res.status).toBe(401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con una sesión cerrada, aunque el token siga vigente', async () => {
        const { app, controlador } = buildApp();
        const usuarioId = await createTestUser(prisma);
        const sesionId = await createTestSession(prisma, usuarioId, { activa: false });
        const token = await signAccessToken({ usuarioId, sesionId });

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(token));

        expect(res.status).toBe(401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con una sesión que no existe', async () => {
        const { app, controlador } = buildApp();
        const usuarioId = await createTestUser(prisma);
        const token = await signAccessToken({ usuarioId, sesionId: 2_000_000_000 });

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(token));

        expect(res.status).toBe(401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con una sesión de otro usuario', async () => {
        const { app, controlador } = buildApp();
        const dueno = await createTestUser(prisma);
        const otro = await createTestUser(prisma);
        const sesionId = await createTestSession(prisma, dueno);
        const token = await signAccessToken({ usuarioId: otro, sesionId });

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(token));

        expect(res.status).toBe(401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con una sesión vencida (más de 12 horas), aunque el token tenga segundos', async () => {
        const { app, controlador } = buildApp();
        const usuarioId = await createTestUser(prisma);
        const fechaInicio = new Date(Date.now() - 13 * 60 * 60 * 1000);
        const sesionId = await createTestSession(prisma, usuarioId, {
            fechaInicio,
            venceEn: new Date(fechaInicio.getTime() + 12 * 60 * 60 * 1000),
        });
        const token = await signAccessToken({ usuarioId, sesionId });

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(token));

        expect(res.status).toBe(401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con el mismo cuerpo en todas las causas, sin mencionar cuál fue', async () => {
        const { app } = buildApp();
        const { usuarioId } = await createAuthenticatedSession();
        const cerrada = await createTestSession(prisma, usuarioId, { activa: false });
        const tokenSesionCerrada = await signAccessToken({ usuarioId, sesionId: cerrada });
        const tokenVencido = await signAccessToken(
            { usuarioId, sesionId: cerrada },
            new Date(Date.now() - 60 * 60 * 1000),
        );

        const cuerpos = await Promise.all([
            request(app).get('/protegida'),
            request(app).get('/protegida').set('Cookie', withAccessCookie('a.b.c')),
            request(app).get('/protegida').set('Cookie', withAccessCookie(tokenVencido)),
            request(app).get('/protegida').set('Cookie', withAccessCookie(tokenSesionCerrada)),
        ]).then((respuestas) => respuestas.map((res) => res.body));

        for (const cuerpo of cuerpos) {
            expect(cuerpo).toEqual(CUERPO_401);
        }
    });

    it('sin token y con un cuerpo inválido: 401 y no 400, porque la autenticación va antes de validar', async () => {
        const { app, controlador } = buildApp();

        const res = await request(app).post('/protegida').send({ nombre: 'x', sobra: true });

        expect(res.status).toBe(401);
        expect(res.body).toEqual(CUERPO_401);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con token válido y un cuerpo inválido: llega a la validación y responde 400', async () => {
        const { app, controlador } = buildApp();
        const { token } = await createAuthenticatedSession();

        const res = await request(app)
            .post('/protegida')
            .set('Cookie', withAccessCookie(token))
            .send({ nombre: 'x' });

        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('VALIDACION');
        expect(controlador).not.toHaveBeenCalled();
    });
});

describe('requireAuth cuando PostgreSQL falla', () => {
    it('responde 500 ERROR_INTERNO y no acepta la petición como autenticada', async () => {
        const { app, controlador } = buildApp();
        const { token } = await createAuthenticatedSession();
        const consulta = vi.spyOn(prisma.sesion, 'findUnique').mockRejectedValueOnce(new Error('conexión caída'));

        const res = await request(app).get('/protegida').set('Cookie', withAccessCookie(token));
        consulta.mockRestore();

        expect(res.status).toBe(500);
        expect(res.body.codigo).toBe('ERROR_INTERNO');
        expect(controlador).not.toHaveBeenCalled();
    });
});

describe('getAuthenticatedUser', () => {
    it('lanza un error si la ruta no pasó por requireAuth', async () => {
        const { app } = buildApp();

        const res = await request(app).get('/sin-autenticar');

        expect(res.status).toBe(500);
        expect(res.body.codigo).toBe('ERROR_INTERNO');
    });

    it.each([
        ['faltan los dos', {}],
        ['falta la sesión', { usuarioId: 1 }],
        ['el usuario es un texto', { usuarioId: '1', sesionId: 1 }],
        ['el usuario es decimal', { usuarioId: 1.5, sesionId: 1 }],
        ['el usuario es cero', { usuarioId: 0, sesionId: 1 }],
        ['la sesión es negativa', { usuarioId: 1, sesionId: -3 }],
        ['el usuario supera el entero seguro', { usuarioId: 2 ** 60, sesionId: 1 }],
    ])('rechaza res.locals cuando %s', (_nombre, locals) => {
        expect(() => getAuthenticatedUser({ locals } as unknown as Response)).toThrow(/requireAuth/);
    });

    it('devuelve el usuario y la sesión de res.locals', () => {
        const res = { locals: { usuarioId: 4, sesionId: 9 } } as unknown as Response;

        expect(getAuthenticatedUser(res)).toEqual({ usuarioId: 4, sesionId: 9 });
    });
});
