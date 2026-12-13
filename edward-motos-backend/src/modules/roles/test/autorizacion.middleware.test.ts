import {
    CLAVES_PERMISO,
    COOKIE_TOKEN_ACCESO,
    COOKIE_TOKEN_CSRF,
    ENCABEZADO_CSRF,
    MENSAJE_SIN_PERMISO,
    respuestaErrorSchema,
    type ClavePermiso,
} from '@edwar-motos/shared';
import express, { Router } from 'express';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createCapturedLogger } from '../../../test-utils/log-capture.js';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../../test-utils/postgres.js';
import { createTestCsrfToken, createTestRole, createTestSession, createTestUser } from '../../../test-utils/sesiones.js';

let url: string;
let prisma: typeof import('../../../db/prisma.js').prisma;
let disconnectPrisma: typeof import('../../../db/prisma.js').disconnectPrisma;
let createApp: typeof import('../../../app.js').createApp;
let signAccessToken: typeof import('../../autenticacion/token-acceso.js').signAccessToken;
let validateRequest: typeof import('../../../http/validate.js').validateRequest;
let createErrorHandler: typeof import('../../../errors/error-handler.js').createErrorHandler;
let env: typeof import('../../../config/env.js').env;
let requirePermission: typeof import('../autorizacion.middleware.js').requirePermission;
let allowWithoutPermission: typeof import('../autorizacion.middleware.js').allowWithoutPermission;
let getAuthorizationMark: typeof import('../autorizacion.middleware.js').getAuthorizationMark;
let invalidateAllPermissions: typeof import('../rol.service.js').invalidateAllPermissions;
let invalidateRolePermissions: typeof import('../rol.service.js').invalidateRolePermissions;
let invalidateUserPermissions: typeof import('../rol.service.js').invalidateUserPermissions;
let listPermissions: typeof import('../../../seed/initial-data.js').listPermissions;
let isTechnicianDefaultPermission: typeof import('../../../seed/initial-data.js').isTechnicianDefaultPermission;

beforeAll(async () => {
    url = await createMigratedTestDatabase();
    // La instancia única de Prisma se importa ya apuntando a la base temporal
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
    ({ prisma, disconnectPrisma } = await import('../../../db/prisma.js'));
    ({ createApp } = await import('../../../app.js'));
    ({ signAccessToken } = await import('../../autenticacion/token-acceso.js'));
    ({ validateRequest } = await import('../../../http/validate.js'));
    ({ createErrorHandler } = await import('../../../errors/error-handler.js'));
    ({ env } = await import('../../../config/env.js'));
    ({ requirePermission, allowWithoutPermission, getAuthorizationMark } = await import('../autorizacion.middleware.js'));
    ({ invalidateAllPermissions, invalidateRolePermissions, invalidateUserPermissions } = await import('../rol.service.js'));
    ({ listPermissions, isTechnicianDefaultPermission } = await import('../../../seed/initial-data.js'));
}, 30_000);

afterAll(async () => {
    await disconnectPrisma?.();
    if (url) {
        await dropPostgresTestDatabase(url);
    }
    vi.unstubAllEnvs();
}, 30_000);

beforeEach(() => {
    invalidateAllPermissions();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

/**
 * Arma la aplicación completa con rutas protegidas que exigen distintos permisos. El controlador es un espía:
 * representa la operación que no debe ejecutarse sin permiso.
 *
 * @returns La aplicación y el espía del controlador.
 */
function buildApp() {
    const controlador = vi.fn();
    const app = createApp({
        logger: createCapturedLogger().logger,
        healthChecks: { postgresql: async () => {}, mongodb: async () => {} },
        extraProtectedRoutes: (router) => {
            router.get('/prueba-clientes', requirePermission('CLIENTES', 'VER'), (_req, res) => {
                controlador();
                res.json({ ok: 'clientes' });
            });
            router.post(
                '/prueba-clientes',
                requirePermission('CLIENTES', 'CREAR'),
                validateRequest({ body: z.strictObject({ nombre: z.string().min(3) }) }),
                (_req, res) => {
                    controlador();
                    res.status(201).json({ creado: true });
                },
            );
            router.get('/prueba-ordenes', requirePermission('ORDENES_SERVICIO', 'VER'), (_req, res) => {
                controlador();
                res.json({ ok: 'ordenes' });
            });
            router.get('/prueba-marcas', requirePermission('MARCAS', 'VER'), (_req, res) => {
                controlador();
                res.json({ ok: 'marcas' });
            });
            router.get('/prueba-repuestos', requirePermission('ORDENES_SERVICIO', 'GESTIONAR_REPUESTOS'), (_req, res) => {
                controlador();
                res.json({ ok: 'repuestos' });
            });
            router.get('/mi-cuenta', allowWithoutPermission('CUENTA_PROPIA'), (_req, res) => {
                controlador();
                res.json({ ok: 'cuenta' });
            });
        },
    });
    return { app, controlador };
}

/**
 * Crea un usuario con un rol con los permisos dados, una sesión activa y su token, y devuelve las cookies.
 *
 * @param permisos - Permisos del rol del usuario.
 * @param opciones - `usuarioId` para reutilizar un usuario ya creado y `estado` del usuario nuevo.
 * @returns Los ids, el valor del encabezado `Cookie` (con y sin la cookie anti-CSRF) y el token anti-CSRF.
 */
async function createLoggedInUser(
    permisos: readonly ClavePermiso[],
    opciones: { estado?: 'ACTIVO' | 'INACTIVO' } = {},
) {
    const rolId = await createTestRole(prisma, { permisos });
    const usuarioId = await createTestUser(prisma, { rolId, estado: opciones.estado });
    const sesionId = await createTestSession(prisma, usuarioId);
    const token = await signAccessToken({ usuarioId, sesionId });
    const csrf = await createTestCsrfToken(sesionId);
    const cookie = `${COOKIE_TOKEN_ACCESO}=${token}`;
    return { rolId, usuarioId, sesionId, token, csrf, cookie, cookieConCsrf: `${cookie}; ${COOKIE_TOKEN_CSRF}=${csrf}` };
}

describe('requirePermission: con permiso', () => {
    it('procesa la petición si el rol del usuario tiene el permiso', async () => {
        const { app, controlador } = buildApp();
        const { cookie } = await createLoggedInUser(['CLIENTES:VER']);

        const respuesta = await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie);

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual({ ok: 'clientes' });
        expect(controlador).toHaveBeenCalledTimes(1);
    });

    it('una ruta que modifica datos también se procesa con permiso', async () => {
        const { app, controlador } = buildApp();
        const { cookieConCsrf, csrf } = await createLoggedInUser(['CLIENTES:CREAR']);

        const respuesta = await request(app)
            .post('/api/v1/prueba-clientes')
            .set('Cookie', cookieConCsrf)
            .set(ENCABEZADO_CSRF, csrf)
            .send({ nombre: 'Ana' });

        expect(respuesta.status).toBe(201);
        expect(controlador).toHaveBeenCalledTimes(1);
    });

    it('un usuario inactivo con un token vigente conserva sus permisos', async () => {
        const { app } = buildApp();
        const { cookie } = await createLoggedInUser(['CLIENTES:VER'], { estado: 'INACTIVO' });

        const respuesta = await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie);

        expect(respuesta.status).toBe(200);
    });
});

describe('requirePermission: sin permiso', () => {
    it('responde 403 SIN_PERMISO con el mensaje fijo y no ejecuta la operación', async () => {
        const { app, controlador } = buildApp();
        const { cookie } = await createLoggedInUser(['CLIENTES:EDITAR']);

        const respuesta = await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie);

        expect(respuesta.status).toBe(403);
        expect(respuesta.body).toEqual({ codigo: 'SIN_PERMISO', mensaje: MENSAJE_SIN_PERMISO });
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('un rol sin ningún permiso recibe 403 en cualquier ruta que exige uno', async () => {
        const { app, controlador } = buildApp();
        const { cookie } = await createLoggedInUser([]);

        for (const ruta of ['/prueba-clientes', '/prueba-ordenes', '/prueba-marcas', '/prueba-repuestos']) {
            const respuesta = await request(app).get(`/api/v1${ruta}`).set('Cookie', cookie);
            expect(respuesta.status, ruta).toBe(403);
        }
        expect(controlador).not.toHaveBeenCalled();
    });

    it('el mismo permiso en otro módulo no sirve', async () => {
        const { app } = buildApp();
        const { cookie } = await createLoggedInUser(['MARCAS:VER']);

        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(403);
        expect((await request(app).get('/api/v1/prueba-marcas').set('Cookie', cookie)).status).toBe(200);
    });

    it('dos rutas con permisos distintos dan el mismo cuerpo, sin nombrar el permiso ni el rol', async () => {
        const { app } = buildApp();
        const { cookie } = await createLoggedInUser([]);

        const uno = await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie);
        const otro = await request(app).get('/api/v1/prueba-repuestos').set('Cookie', cookie);

        expect(uno.body).toEqual(otro.body);
        const texto = JSON.stringify(uno.body);
        expect(texto).not.toMatch(/CLIENTES|VER|GESTIONAR|ORDENES|rol/i);
    });

    it('una petición directa que modificaría datos no los modifica', async () => {
        const { app, controlador } = buildApp();
        const { cookieConCsrf, csrf } = await createLoggedInUser(['CLIENTES:VER']);

        const respuesta = await request(app)
            .post('/api/v1/prueba-clientes')
            .set('Cookie', cookieConCsrf)
            .set(ENCABEZADO_CSRF, csrf)
            .send({ nombre: 'Ana' });

        expect(respuesta.status).toBe(403);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('un token con afirmaciones de rol y permisos, y encabezados, consulta y cuerpo que dicen tener el permiso, no cambian el resultado', async () => {
        const { app, controlador } = buildApp();
        const rolId = await createTestRole(prisma, { permisos: [] });
        const usuarioId = await createTestUser(prisma, { rolId });
        const sesionId = await createTestSession(prisma, usuarioId);
        const token = await new SignJWT({
            sid: sesionId,
            rol: 'Administrador',
            permisos: [...CLAVES_PERMISO],
            scope: 'CLIENTES:VER',
        })
            .setProtectedHeader({ alg: 'HS256' })
            .setSubject(String(usuarioId))
            .setIssuedAt()
            .setExpirationTime('15m')
            .sign(new TextEncoder().encode(env.JWT_SECRET));
        const csrf = await createTestCsrfToken(sesionId);
        const cookie = `${COOKIE_TOKEN_ACCESO}=${token}`;

        const get = await request(app)
            .get('/api/v1/prueba-clientes?permisos=CLIENTES:VER&rol=Administrador')
            .set('Cookie', cookie)
            .set('X-Permisos', 'CLIENTES:VER')
            .set('X-Rol', 'Administrador');
        const post = await request(app)
            .post('/api/v1/prueba-clientes')
            .set('Cookie', `${cookie}; ${COOKIE_TOKEN_CSRF}=${csrf}`)
            .set(ENCABEZADO_CSRF, csrf)
            .send({ nombre: 'Ana', permisos: ['CLIENTES:CREAR'], rol: 'Administrador' });

        expect(get.status).toBe(403);
        expect(post.status).toBe(403);
        expect(controlador).not.toHaveBeenCalled();
    });
});

describe('requirePermission: roles predeterminados de la semilla', () => {
    it('el Administrador es atendido en las tres rutas y el Técnico solo en la primera', async () => {
        const { app } = buildApp();
        const administrador = await createLoggedInUser(listPermissions().map((p) => `${p.modulo}:${p.accion}` as ClavePermiso));
        const tecnico = await createLoggedInUser(
            listPermissions()
                .filter(isTechnicianDefaultPermission)
                .map((p) => `${p.modulo}:${p.accion}` as ClavePermiso),
        );
        const rutas = ['/prueba-ordenes', '/prueba-marcas', '/prueba-repuestos'];

        const delAdministrador = await Promise.all(
            rutas.map(async (ruta) => (await request(app).get(`/api/v1${ruta}`).set('Cookie', administrador.cookie)).status),
        );
        const delTecnico = await Promise.all(
            rutas.map(async (ruta) => (await request(app).get(`/api/v1${ruta}`).set('Cookie', tecnico.cookie)).status),
        );

        expect(delAdministrador).toEqual([200, 200, 200]);
        expect(delTecnico).toEqual([200, 403, 403]);
    });
});

describe('orden de la cadena: autenticar, autorizar, validar', () => {
    it('sin token responde 401 y no 403', async () => {
        const { app, controlador } = buildApp();

        const respuesta = await request(app).get('/api/v1/prueba-clientes');

        expect(respuesta.status).toBe(401);
        expect(respuesta.body.codigo).toBe('NO_AUTENTICADO');
        expect(controlador).not.toHaveBeenCalled();
    });

    it('con una sesión cerrada responde 401 y no 403', async () => {
        const { app } = buildApp();
        const { cookie, sesionId } = await createLoggedInUser(['CLIENTES:VER']);
        await prisma.sesion.update({
            where: { id: BigInt(sesionId) },
            data: { activa: false, fechaCierre: new Date(), motivoCierre: 'CIERRE_MANUAL' },
        });

        const respuesta = await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie);

        expect(respuesta.status).toBe(401);
    });

    it('sin permiso y con un cuerpo inválido responde 403 y no 400', async () => {
        const { app } = buildApp();
        const { cookieConCsrf, csrf } = await createLoggedInUser([]);

        const respuesta = await request(app)
            .post('/api/v1/prueba-clientes')
            .set('Cookie', cookieConCsrf)
            .set(ENCABEZADO_CSRF, csrf)
            .send({ nombre: 'x', otro: 1 });

        expect(respuesta.status).toBe(403);
        expect(respuesta.body.codigo).toBe('SIN_PERMISO');
    });

    it('con permiso y con un cuerpo inválido responde 400 VALIDACION con un error por campo', async () => {
        const { app, controlador } = buildApp();
        const { cookieConCsrf, csrf } = await createLoggedInUser(['CLIENTES:CREAR']);

        const respuesta = await request(app)
            .post('/api/v1/prueba-clientes')
            .set('Cookie', cookieConCsrf)
            .set(ENCABEZADO_CSRF, csrf)
            .send({ nombre: 'x' });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.codigo).toBe('VALIDACION');
        expect(respuesta.body.errores).toEqual([expect.objectContaining({ campo: 'nombre' })]);
        expect(controlador).not.toHaveBeenCalled();
    });

    it('una ruta inexistente responde 404 con token y 401 sin token, nunca 403', async () => {
        const { app } = buildApp();
        const { cookie } = await createLoggedInUser([]);

        const conToken = await request(app).get('/api/v1/no-existe').set('Cookie', cookie);
        const sinToken = await request(app).get('/api/v1/no-existe');

        expect(conToken.status).toBe(404);
        expect(conToken.body.codigo).toBe('NO_ENCONTRADO');
        expect(sinToken.status).toBe(401);
    });
});

describe('cambios de rol y de permisos', () => {
    it('quitar un permiso al rol: la siguiente petición con el mismo token da 403', async () => {
        const { app } = buildApp();
        const { cookie, rolId } = await createLoggedInUser(['CLIENTES:VER']);
        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(200);

        await prisma.rolPermiso.deleteMany({ where: { rolId: BigInt(rolId) } });
        invalidateRolePermissions(rolId);

        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(403);
    });

    it('agregar un permiso al rol: la siguiente petición con el mismo token se procesa', async () => {
        const { app } = buildApp();
        const { cookie, rolId } = await createLoggedInUser([]);
        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(403);

        const donante = await createTestRole(prisma, { permisos: ['CLIENTES:VER'] });
        const permiso = await prisma.rolPermiso.findFirstOrThrow({ where: { rolId: BigInt(donante) } });
        await prisma.rolPermiso.create({ data: { rolId: BigInt(rolId), permisoId: permiso.permisoId } });
        invalidateRolePermissions(rolId);

        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(200);
    });

    it('cambiar el rol del usuario a uno sin el permiso: la siguiente petición da 403', async () => {
        const { app } = buildApp();
        const { cookie, usuarioId } = await createLoggedInUser(['CLIENTES:VER']);
        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(200);

        const sinPermiso = await createTestRole(prisma, { permisos: ['MARCAS:VER'] });
        await prisma.usuario.update({ where: { id: BigInt(usuarioId) }, data: { rolId: BigInt(sinPermiso) } });
        invalidateUserPermissions(usuarioId);

        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(403);
        expect((await request(app).get('/api/v1/prueba-marcas').set('Cookie', cookie)).status).toBe(200);
    });

    it('quitar un permiso al rol aplica también a otro usuario del mismo rol que ya había sido atendido', async () => {
        const { app } = buildApp();
        const uno = await createLoggedInUser(['CLIENTES:VER']);
        const sesionOtro = await (async () => {
            const otroUsuarioId = await createTestUser(prisma, { rolId: uno.rolId });
            const otraSesion = await createTestSession(prisma, otroUsuarioId);
            return `${COOKIE_TOKEN_ACCESO}=${await signAccessToken({ usuarioId: otroUsuarioId, sesionId: otraSesion })}`;
        })();
        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', uno.cookie)).status).toBe(200);
        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', sesionOtro)).status).toBe(200);

        await prisma.rolPermiso.deleteMany({ where: { rolId: BigInt(uno.rolId) } });
        invalidateRolePermissions(uno.rolId);

        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', uno.cookie)).status).toBe(403);
        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', sesionOtro)).status).toBe(403);
    });

    it('un cambio directo en la base, sin invalidar, aplica a los 60 segundos y no antes', async () => {
        const { app } = buildApp();
        const { cookie, rolId } = await createLoggedInUser(['CLIENTES:VER']);
        vi.useFakeTimers({ toFake: ['Date'] });
        const inicio = Date.now();
        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(200);

        await prisma.rolPermiso.deleteMany({ where: { rolId: BigInt(rolId) } });

        vi.setSystemTime(inicio + 30_000);
        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(200);
        vi.setSystemTime(inicio + 61_000);
        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(403);
    });

    it('un cambio en la base antes de la primera petición se ve en la primera petición', async () => {
        const { app } = buildApp();
        const { cookie, rolId } = await createLoggedInUser(['CLIENTES:VER']);

        await prisma.rolPermiso.deleteMany({ where: { rolId: BigInt(rolId) } });

        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(403);
    });
});

describe('fallos al leer los permisos', () => {
    it('con la base caída responde 500 ERROR_INTERNO, no ejecuta la operación y no autoriza', async () => {
        const { app, controlador } = buildApp();
        const { cookie } = await createLoggedInUser(['CLIENTES:VER']);
        vi.spyOn(prisma.rol, 'findFirst').mockRejectedValueOnce(new Error('conexión caída'));

        const respuesta = await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie);

        expect(respuesta.status).toBe(500);
        expect(respuesta.body.codigo).toBe('ERROR_INTERNO');
        expect(JSON.stringify(respuesta.body)).not.toContain('conexión caída');
        expect(controlador).not.toHaveBeenCalled();
    });

    it('al volver la base, la petición siguiente aplica los permisos del rol sin arrastrar el fallo', async () => {
        const { app } = buildApp();
        const { cookie } = await createLoggedInUser(['CLIENTES:VER']);
        vi.spyOn(prisma.rol, 'findFirst').mockRejectedValueOnce(new Error('conexión caída'));

        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(500);
        expect((await request(app).get('/api/v1/prueba-clientes').set('Cookie', cookie)).status).toBe(200);
    });

    it('una ruta que no pasó por requireAuth responde 500 y no se autoriza', async () => {
        const app = express();
        app.get('/sin-auth', requirePermission('CLIENTES', 'VER'), (_req, res) => {
            res.json({ ok: true });
        });
        app.use(createErrorHandler(createCapturedLogger().logger));

        const respuesta = await request(app).get('/sin-auth');

        expect(respuesta.status).toBe(500);
        expect(respuesta.body.codigo).toBe('ERROR_INTERNO');
    });
});

describe('allowWithoutPermission', () => {
    it('deja pasar a un usuario autenticado cuyo rol no tiene ningún permiso', async () => {
        const { app, controlador } = buildApp();
        const { cookie } = await createLoggedInUser([]);

        const respuesta = await request(app).get('/api/v1/mi-cuenta').set('Cookie', cookie);

        expect(respuesta.status).toBe(200);
        expect(controlador).toHaveBeenCalledTimes(1);
    });

    it('sigue exigiendo autenticación', async () => {
        const { app } = buildApp();

        expect((await request(app).get('/api/v1/mi-cuenta')).status).toBe(401);
    });

    it('rechaza un motivo que no está en la lista cerrada', () => {
        expect(() => allowWithoutPermission('OTRO' as never)).toThrow(RangeError);
    });

    it('un motivo imposible de convertir a texto también lanza RangeError, no TypeError', () => {
        expect(() => allowWithoutPermission(Object.create(null) as never)).toThrow(RangeError);
    });
});

describe('declaración al montar la ruta', () => {
    it('una pareja que no está en la Tabla 1 lanza al montarse y la ruta no queda registrada', () => {
        const router = Router();

        expect(() =>
            router.get('/bitacora', requirePermission('BITACORA', 'CREAR' as never), (_req, res) => {
                res.json({});
            }),
        ).toThrow(RangeError);
        expect(router.stack).toHaveLength(0);
    });

    it.each([
        ['un módulo heredado de Object.prototype', 'constructor', 'VER'],
        ['una acción en minúsculas', 'CLIENTES', 'ver'],
        ['una acción de otro módulo', 'CONFIGURACION', 'INACTIVAR'],
    ])('rechaza %s', (_descripcion, modulo, accion) => {
        expect(() => requirePermission(modulo as never, accion as never)).toThrow(RangeError);
    });

    it('un valor imposible de convertir a texto (objeto sin prototipo) lanza RangeError, no TypeError', () => {
        expect(() => requirePermission('CLIENTES', Object.create(null) as never)).toThrow(RangeError);
        expect(() => requirePermission(Object.create(null) as never, 'VER' as never)).toThrow(RangeError);
    });

    it('createApp falla al construirse si una ruta pide un permiso inexistente', () => {
        expect(() =>
            createApp({
                logger: createCapturedLogger().logger,
                extraProtectedRoutes: (router) => {
                    router.get('/x', requirePermission('BITACORA', 'EDITAR' as never), (_req, res) => {
                        res.json({});
                    });
                },
            }),
        ).toThrow(RangeError);
    });
});

describe('getAuthorizationMark', () => {
    it('lee el permiso que exige la ruta y el motivo de la que no exige ninguno', () => {
        expect(getAuthorizationMark(requirePermission('CLIENTES', 'VER'))).toEqual({ tipo: 'PERMISO', clave: 'CLIENTES:VER' });
        expect(getAuthorizationMark(allowWithoutPermission('CUENTA_PROPIA'))).toEqual({
            tipo: 'SIN_PERMISO',
            motivo: 'CUENTA_PROPIA',
        });
    });

    it('devuelve undefined para cualquier otro valor', () => {
        expect(getAuthorizationMark(() => undefined)).toBeUndefined();
        expect(getAuthorizationMark(undefined)).toBeUndefined();
        expect(getAuthorizationMark({})).toBeUndefined();
        expect(getAuthorizationMark('CLIENTES:VER')).toBeUndefined();
    });

    it('la marca no es enumerable: no aparece al recorrer las propiedades del middleware', () => {
        const middleware = requirePermission('CLIENTES', 'VER');

        expect(Object.keys(middleware)).toEqual([]);
        expect(Object.getOwnPropertySymbols(middleware)).toHaveLength(1);
    });
});
