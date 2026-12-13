import {
    CLAVES_PERMISO,
    COOKIE_TOKEN_ACCESO,
    COOKIE_TOKEN_CSRF,
    ENCABEZADO_CSRF,
    perfilPropioSchema,
    respuestaErrorSchema,
    type ClavePermiso,
} from '@edwar-motos/shared';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCapturedLogger } from '../../../test-utils/log-capture.js';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../../test-utils/postgres.js';
import { createTestCsrfToken, createTestRole, createTestSession, createTestUser } from '../../../test-utils/sesiones.js';

let url: string;
let prisma: typeof import('../../../db/prisma.js').prisma;
let disconnectPrisma: typeof import('../../../db/prisma.js').disconnectPrisma;
let createApp: typeof import('../../../app.js').createApp;
let signAccessToken: typeof import('../../autenticacion/token-acceso.js').signAccessToken;
let requirePermission: typeof import('../../roles/index.js').requirePermission;
let invalidateAllPermissions: typeof import('../../roles/index.js').invalidateAllPermissions;
let invalidateRolePermissions: typeof import('../../roles/index.js').invalidateRolePermissions;
let invalidateUserPermissions: typeof import('../../roles/index.js').invalidateUserPermissions;
let listPermissions: typeof import('../../../seed/initial-data.js').listPermissions;
let isTechnicianDefaultPermission: typeof import('../../../seed/initial-data.js').isTechnicianDefaultPermission;
let HASH_DE_RELLENO: typeof import('../../../test-utils/sesiones.js').HASH_DE_RELLENO;

beforeAll(async () => {
    url = await createMigratedTestDatabase();
    // La instancia única de Prisma se importa ya apuntando a la base temporal
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
    ({ prisma, disconnectPrisma } = await import('../../../db/prisma.js'));
    ({ createApp } = await import('../../../app.js'));
    ({ signAccessToken } = await import('../../autenticacion/token-acceso.js'));
    ({ requirePermission, invalidateAllPermissions, invalidateRolePermissions, invalidateUserPermissions } =
        await import('../../roles/index.js'));
    ({ listPermissions, isTechnicianDefaultPermission } = await import('../../../seed/initial-data.js'));
    ({ HASH_DE_RELLENO } = await import('../../../test-utils/sesiones.js'));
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
 * Arma la aplicación completa, con las rutas reales de `/api/v1` y dos rutas auxiliares protegidas que
 * exigen un permiso cada una (para comparar `/me` con lo que aplica la autorización).
 *
 * @returns La aplicación.
 */
function buildApp() {
    return createApp({
        logger: createCapturedLogger().logger,
        healthChecks: { postgresql: async () => {}, mongodb: async () => {} },
        extraProtectedRoutes: (router) => {
            router.get('/aux-clientes', requirePermission('CLIENTES', 'VER'), (_req, res) => {
                res.json({ ok: true });
            });
            router.get('/aux-marcas', requirePermission('MARCAS', 'VER'), (_req, res) => {
                res.json({ ok: true });
            });
        },
    });
}

/**
 * Crea un usuario con un rol con los permisos dados, una sesión activa y su token, y devuelve las cookies.
 *
 * @param permisos - Permisos del rol del usuario.
 * @param nombreRol - Nombre del rol.
 * @returns Los ids, el valor del encabezado `Cookie` (con y sin la cookie anti-CSRF) y el token anti-CSRF.
 */
async function createLoggedInUser(permisos: readonly ClavePermiso[], nombreRol?: string) {
    const rolId = await createTestRole(prisma, { permisos, nombre: nombreRol });
    const usuarioId = await createTestUser(prisma, { rolId });
    const sesionId = await createTestSession(prisma, usuarioId);
    const token = await signAccessToken({ usuarioId, sesionId });
    const csrf = await createTestCsrfToken(sesionId);
    const cookie = `${COOKIE_TOKEN_ACCESO}=${token}`;
    return { rolId, usuarioId, sesionId, csrf, cookie, cookieConCsrf: `${cookie}; ${COOKIE_TOKEN_CSRF}=${csrf}` };
}

const TODOS_LOS_PERMISOS = (): ClavePermiso[] => listPermissions().map((p) => `${p.modulo}:${p.accion}` as ClavePermiso);
const PERMISOS_DEL_TECNICO = (): ClavePermiso[] =>
    listPermissions()
        .filter(isTechnicianDefaultPermission)
        .map((p) => `${p.modulo}:${p.accion}` as ClavePermiso);

describe('GET /api/v1/me', () => {
    it('un Técnico con los permisos por defecto recibe su perfil, su rol y sus 13 permisos', async () => {
        const { cookie, usuarioId, rolId } = await createLoggedInUser(PERMISOS_DEL_TECNICO(), 'Técnico');

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.usuario).toMatchObject({ id: usuarioId, nombre: 'Usuario de prueba' });
        expect(respuesta.body.rol).toEqual({ id: rolId, nombre: 'Técnico' });
        expect(respuesta.body.permisos).toHaveLength(13);
        expect(respuesta.body.permisos).toContain('ORDENES_SERVICIO:VER');
        expect(respuesta.body.permisos).not.toContain('MARCAS:VER');
        expect(respuesta.body.permisos).not.toContain('ORDENES_SERVICIO:GESTIONAR_REPUESTOS');
    });

    it('la respuesta no se guarda en cachés: Cache-Control no-store', async () => {
        const { cookie } = await createLoggedInUser([]);

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);

        expect(respuesta.status).toBe(200);
        expect(respuesta.headers['cache-control']).toBe('no-store');
    });

    it('el Administrador recibe los 34 permisos del sistema, en el orden del catálogo', async () => {
        const { cookie } = await createLoggedInUser(TODOS_LOS_PERMISOS(), 'Administrador');

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.rol.nombre).toBe('Administrador');
        expect(respuesta.body.permisos).toEqual([...CLAVES_PERMISO]);
    });

    it('un rol sin permisos recibe 200 con la lista vacía y no 403', async () => {
        const { cookie } = await createLoggedInUser([]);

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.permisos).toEqual([]);
    });

    it('un usuario con contraseña temporal lo indica', async () => {
        const { cookie, usuarioId } = await createLoggedInUser([]);
        await prisma.usuario.update({ where: { id: BigInt(usuarioId) }, data: { requiereCambioContrasena: true } });

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);

        expect(respuesta.body.usuario.requiereCambioContrasena).toBe(true);
    });

    it('el cuerpo cumple el esquema de shared, con los ids como números', async () => {
        const { cookie } = await createLoggedInUser(['CLIENTES:VER']);

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);
        const resultado = perfilPropioSchema.safeParse(respuesta.body);

        expect(resultado.success).toBe(true);
        expect(typeof respuesta.body.usuario.id).toBe('number');
        expect(typeof respuesta.body.rol.id).toBe('number');
    });

    it('el cuerpo tiene exactamente las claves previstas y ningún dato sensible', async () => {
        const { cookie, usuarioId } = await createLoggedInUser(['CLIENTES:VER']);
        await prisma.usuario.update({
            where: { id: BigInt(usuarioId) },
            data: { intentosFallidos: 3, bloqueadoHasta: new Date(Date.now() + 60_000) },
        });

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);

        expect(Object.keys(respuesta.body).sort()).toEqual(['permisos', 'rol', 'usuario']);
        expect(Object.keys(respuesta.body.usuario).sort()).toEqual(['correo', 'id', 'nombre', 'requiereCambioContrasena']);
        expect(Object.keys(respuesta.body.rol).sort()).toEqual(['id', 'nombre']);
        const texto = JSON.stringify(respuesta.body);
        for (const prohibido of ['contrasenaHash', 'intentosFallidos', 'bloqueadoHasta', 'tokenRenovacionHash', HASH_DE_RELLENO, '$argon2id']) {
            expect(texto).not.toContain(prohibido);
        }
    });

    it('devuelve solo los datos del usuario autenticado, no los de otro usuario', async () => {
        const otro = await createLoggedInUser(['MARCAS:VER']);
        const { cookie } = await createLoggedInUser(['CLIENTES:VER']);

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);

        expect(respuesta.body.usuario.id).not.toBe(otro.usuarioId);
        expect(respuesta.body.permisos).toEqual(['CLIENTES:VER']);
    });

    it('ignora una consulta con parámetros', async () => {
        const { cookie } = await createLoggedInUser(['CLIENTES:VER']);

        const respuesta = await request(buildApp()).get('/api/v1/me?x=1&usuarioId=9999').set('Cookie', cookie);

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.permisos).toEqual(['CLIENTES:VER']);
    });

    it('un POST a /me no existe: responde 404 NO_ENCONTRADO', async () => {
        const { cookieConCsrf, csrf } = await createLoggedInUser(['CLIENTES:VER']);

        const respuesta = await request(buildApp())
            .post('/api/v1/me')
            .set('Cookie', cookieConCsrf)
            .set(ENCABEZADO_CSRF, csrf)
            .send({});

        expect(respuesta.status).toBe(404);
        expect(respuesta.body.codigo).toBe('NO_ENCONTRADO');
    });
});

describe('GET /api/v1/me: autenticación', () => {
    it('sin token responde 401 NO_AUTENTICADO', async () => {
        const respuesta = await request(buildApp()).get('/api/v1/me');

        expect(respuesta.status).toBe(401);
        expect(respuesta.body.codigo).toBe('NO_AUTENTICADO');
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
    });

    it('con la sesión cerrada responde 401', async () => {
        const { cookie, sesionId } = await createLoggedInUser(['CLIENTES:VER']);
        await prisma.sesion.update({
            where: { id: BigInt(sesionId) },
            data: { activa: false, fechaCierre: new Date(), motivoCierre: 'CIERRE_MANUAL' },
        });

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);

        expect(respuesta.status).toBe(401);
        expect(respuesta.body.permisos).toBeUndefined();
    });

    it('con un token firmado con otra clave responde 401', async () => {
        const { usuarioId, sesionId } = await createLoggedInUser(['CLIENTES:VER']);
        const falso = await new SignJWT({ sid: sesionId })
            .setProtectedHeader({ alg: 'HS256' })
            .setSubject(String(usuarioId))
            .setIssuedAt()
            .setExpirationTime('15m')
            .sign(new TextEncoder().encode('otra-clave-distinta-de-la-del-servidor-0123456789'));

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', `${COOKIE_TOKEN_ACCESO}=${falso}`);

        expect(respuesta.status).toBe(401);
    });
});

describe('GET /api/v1/me: vigencia de los permisos', () => {
    it('quitar un permiso al rol se ve en /me tras invalidar, con el mismo token', async () => {
        const { cookie, rolId } = await createLoggedInUser(['CLIENTES:VER', 'MARCAS:VER']);
        const app = buildApp();
        expect((await request(app).get('/api/v1/me').set('Cookie', cookie)).body.permisos).toEqual(['CLIENTES:VER', 'MARCAS:VER']);

        const permiso = await prisma.permiso.findUniqueOrThrow({ where: { modulo_accion: { modulo: 'MARCAS', accion: 'VER' } } });
        await prisma.rolPermiso.delete({ where: { rolId_permisoId: { rolId: BigInt(rolId), permisoId: permiso.id } } });
        invalidateRolePermissions(rolId);

        expect((await request(app).get('/api/v1/me').set('Cookie', cookie)).body.permisos).toEqual(['CLIENTES:VER']);
    });

    it('cambiarle el rol al usuario se ve en /me tras invalidar, con el rol nuevo y sus permisos', async () => {
        const { cookie, usuarioId } = await createLoggedInUser(['CLIENTES:VER']);
        const app = buildApp();
        await request(app).get('/api/v1/me').set('Cookie', cookie);

        const nuevoRol = await createTestRole(prisma, { nombre: 'Rol nuevo', permisos: ['BITACORA:VER'] });
        await prisma.usuario.update({ where: { id: BigInt(usuarioId) }, data: { rolId: BigInt(nuevoRol) } });
        invalidateUserPermissions(usuarioId);

        const respuesta = await request(app).get('/api/v1/me').set('Cookie', cookie);
        expect(respuesta.body.rol).toEqual({ id: nuevoRol, nombre: 'Rol nuevo' });
        expect(respuesta.body.permisos).toEqual(['BITACORA:VER']);
    });

    it('sin invalidar, un cambio directo en la base se ve a los 60 segundos y no antes', async () => {
        const { cookie, rolId } = await createLoggedInUser(['CLIENTES:VER']);
        const app = buildApp();
        vi.useFakeTimers({ toFake: ['Date'] });
        const inicio = Date.now();
        await request(app).get('/api/v1/me').set('Cookie', cookie);

        await prisma.rolPermiso.deleteMany({ where: { rolId: BigInt(rolId) } });

        vi.setSystemTime(inicio + 30_000);
        expect((await request(app).get('/api/v1/me').set('Cookie', cookie)).body.permisos).toEqual(['CLIENTES:VER']);
        vi.setSystemTime(inicio + 61_000);
        expect((await request(app).get('/api/v1/me').set('Cookie', cookie)).body.permisos).toEqual([]);
    });

    it('coincide con la autorización: pasa la ruta de un permiso de la lista y da 403 en la de uno que no figura', async () => {
        const { cookie } = await createLoggedInUser(['CLIENTES:VER']);
        const app = buildApp();

        const perfil = await request(app).get('/api/v1/me').set('Cookie', cookie);
        const conPermiso = await request(app).get('/api/v1/aux-clientes').set('Cookie', cookie);
        const sinPermiso = await request(app).get('/api/v1/aux-marcas').set('Cookie', cookie);

        expect(perfil.body.permisos).toContain('CLIENTES:VER');
        expect(perfil.body.permisos).not.toContain('MARCAS:VER');
        expect(conPermiso.status).toBe(200);
        expect(sinPermiso.status).toBe(403);
    });

    it('comparte la caché con la autorización: una petición a una ruta con permiso no repite la consulta del rol en /me', async () => {
        const { cookie } = await createLoggedInUser(['CLIENTES:VER']);
        const app = buildApp();
        const consulta = vi.spyOn(prisma.rol, 'findFirst');

        await request(app).get('/api/v1/aux-clientes').set('Cookie', cookie);
        await request(app).get('/api/v1/me').set('Cookie', cookie);

        expect(consulta).toHaveBeenCalledTimes(1);
    });
});

describe('GET /api/v1/me: fallos', () => {
    it('con PostgreSQL caído al leer el usuario responde 500 ERROR_INTERNO sin datos', async () => {
        const { cookie } = await createLoggedInUser(['CLIENTES:VER']);
        vi.spyOn(prisma.usuario, 'findUnique').mockRejectedValueOnce(new Error('conexión caída'));

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);

        expect(respuesta.status).toBe(500);
        expect(respuesta.body).toEqual({ codigo: 'ERROR_INTERNO', mensaje: expect.any(String) });
        expect(JSON.stringify(respuesta.body)).not.toContain('conexión caída');
    });

    it('con PostgreSQL caído al leer el rol responde 500 ERROR_INTERNO sin datos', async () => {
        const { cookie } = await createLoggedInUser(['CLIENTES:VER']);
        vi.spyOn(prisma.rol, 'findFirst').mockRejectedValueOnce(new Error('conexión caída'));

        const respuesta = await request(buildApp()).get('/api/v1/me').set('Cookie', cookie);

        expect(respuesta.status).toBe(500);
        expect(respuesta.body.codigo).toBe('ERROR_INTERNO');
        expect(respuesta.body.permisos).toBeUndefined();
    });
});
