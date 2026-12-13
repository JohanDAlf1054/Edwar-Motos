import { CLAVES_PERMISO } from '@edwar-motos/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../../test-utils/postgres.js';
import { createTestRole, createTestUser } from '../../../test-utils/sesiones.js';

let url: string;
let prisma: typeof import('../../../db/prisma.js').prisma;
let disconnectPrisma: typeof import('../../../db/prisma.js').disconnectPrisma;
let getUserAccess: typeof import('../rol.service.js').getUserAccess;
let invalidateUserPermissions: typeof import('../rol.service.js').invalidateUserPermissions;
let invalidateRolePermissions: typeof import('../rol.service.js').invalidateRolePermissions;
let invalidateAllPermissions: typeof import('../rol.service.js').invalidateAllPermissions;
let countCachedUsers: typeof import('../rol.service.js').countCachedUsers;
let findRoleWithPermissionsByUserId: typeof import('../rol.repository.js').findRoleWithPermissionsByUserId;

beforeAll(async () => {
    url = await createMigratedTestDatabase();
    // La instancia única de Prisma se importa ya apuntando a la base temporal
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
    ({ prisma, disconnectPrisma } = await import('../../../db/prisma.js'));
    ({ getUserAccess, invalidateUserPermissions, invalidateRolePermissions, invalidateAllPermissions, countCachedUsers } =
        await import('../rol.service.js'));
    ({ findRoleWithPermissionsByUserId } = await import('../rol.repository.js'));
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
 * Quita un permiso a un rol directamente en la base, sin pasar por la aplicación ni la caché.
 *
 * @param rolId - Id del rol.
 * @param modulo - Módulo del permiso.
 * @param accion - Acción del permiso.
 */
async function removeRolePermissionDirectly(rolId: number, modulo: 'CLIENTES', accion: 'VER' | 'EDITAR'): Promise<void> {
    const permiso = await prisma.permiso.findUniqueOrThrow({ where: { modulo_accion: { modulo, accion } } });
    await prisma.rolPermiso.delete({ where: { rolId_permisoId: { rolId: BigInt(rolId), permisoId: permiso.id } } });
}

describe('findRoleWithPermissionsByUserId', () => {
    it('devuelve el rol del usuario con sus permisos y los ids como número', async () => {
        const rolId = await createTestRole(prisma, { nombre: 'Rol del repositorio', permisos: ['CLIENTES:VER', 'MARCAS:VER'] });
        const usuarioId = await createTestUser(prisma, { rolId });

        const rol = await findRoleWithPermissionsByUserId(usuarioId);

        expect(rol).toMatchObject({ id: rolId, nombre: 'Rol del repositorio' });
        expect(typeof rol?.id).toBe('number');
        expect(rol?.permisos).toEqual(
            expect.arrayContaining([
                { modulo: 'CLIENTES', accion: 'VER' },
                { modulo: 'MARCAS', accion: 'VER' },
            ]),
        );
        expect(rol?.permisos).toHaveLength(2);
    });

    it('devuelve null si no hay un usuario con ese id', async () => {
        await expect(findRoleWithPermissionsByUserId(2_000_000_000)).resolves.toBeNull();
    });
});

describe('getUserAccess', () => {
    it('devuelve el rol y los permisos de un rol con varios permisos', async () => {
        const rolId = await createTestRole(prisma, { nombre: 'Rol de varios', permisos: ['CLIENTES:VER', 'CLIENTES:EDITAR', 'ROLES:ELIMINAR'] });
        const usuarioId = await createTestUser(prisma, { rolId });

        const acceso = await getUserAccess(usuarioId);

        expect(acceso.rol).toEqual({ id: rolId, nombre: 'Rol de varios' });
        expect([...acceso.permisos]).toEqual(['CLIENTES:VER', 'CLIENTES:EDITAR', 'ROLES:ELIMINAR']);
    });

    it('un rol sin permisos da un conjunto vacío, con el rol', async () => {
        const rolId = await createTestRole(prisma, { nombre: 'Rol vacío' });
        const usuarioId = await createTestUser(prisma, { rolId });

        const acceso = await getUserAccess(usuarioId);

        expect(acceso.rol).toEqual({ id: rolId, nombre: 'Rol vacío' });
        expect(acceso.permisos.size).toBe(0);
    });

    it('devuelve los permisos en el orden del catálogo, sin importar el orden en que se asignaron', async () => {
        const rolId = await createTestRole(prisma, {
            permisos: ['BITACORA:VER', 'ORDENES_SERVICIO:CANCELAR', 'CLIENTES:VER', 'ORDENES_SERVICIO:VER'],
        });
        const usuarioId = await createTestUser(prisma, { rolId });

        const acceso = await getUserAccess(usuarioId);

        const esperado = CLAVES_PERMISO.filter((clave) =>
            ['BITACORA:VER', 'ORDENES_SERVICIO:CANCELAR', 'CLIENTES:VER', 'ORDENES_SERVICIO:VER'].includes(clave),
        );
        expect([...acceso.permisos]).toEqual(esperado);
    });

    it('dos usuarios del mismo rol ven los mismos permisos', async () => {
        const rolId = await createTestRole(prisma, { permisos: ['MARCAS:VER'] });
        const uno = await createTestUser(prisma, { rolId });
        const otro = await createTestUser(prisma, { rolId });

        const [accesoUno, accesoOtro] = await Promise.all([getUserAccess(uno), getUserAccess(otro)]);

        expect([...accesoUno.permisos]).toEqual(['MARCAS:VER']);
        expect([...accesoOtro.permisos]).toEqual(['MARCAS:VER']);
        expect(countCachedUsers()).toBe(2);
    });

    it('un par módulo-acción fuera del catálogo se ignora', async () => {
        // La tabla permiso no tiene llave que lo impida salvo los ENUM, así que se simula con el repositorio
        const rolId = await createTestRole(prisma, { permisos: ['CLIENTES:VER'] });
        const usuarioId = await createTestUser(prisma, { rolId });
        const repositorio = await import('../rol.repository.js');
        vi.spyOn(repositorio, 'findRoleWithPermissionsByUserId').mockResolvedValueOnce({
            id: rolId,
            nombre: 'Rol raro',
            permisos: [
                { modulo: 'CLIENTES', accion: 'VER' },
                { modulo: 'BITACORA', accion: 'CREAR' },
                { modulo: 'constructor', accion: 'VER' },
            ],
        });

        const acceso = await getUserAccess(usuarioId);

        expect([...acceso.permisos]).toEqual(['CLIENTES:VER']);
    });

    it('un usuario inexistente da un acceso sin rol ni permisos y no se guarda', async () => {
        const acceso = await getUserAccess(2_000_000_000);

        expect(acceso.rol).toBeNull();
        expect(acceso.permisos.size).toBe(0);
        expect(countCachedUsers()).toBe(0);
    });

    it('acepta ids mayores que el entero seguro sin lanzar ni dar permisos', async () => {
        await expect(getUserAccess(Number.MAX_SAFE_INTEGER)).resolves.toMatchObject({ rol: null });
    });
});

describe('la caché', () => {
    it('la segunda lectura no vuelve a consultar la base: ve lo guardado aunque la base cambie', async () => {
        const rolId = await createTestRole(prisma, { permisos: ['CLIENTES:VER', 'CLIENTES:EDITAR'] });
        const usuarioId = await createTestUser(prisma, { rolId });
        await getUserAccess(usuarioId);

        await removeRolePermissionDirectly(rolId, 'CLIENTES', 'EDITAR');

        const acceso = await getUserAccess(usuarioId);
        expect(acceso.permisos.has('CLIENTES:EDITAR')).toBe(true);
    });

    it('el resultado es una copia: mutar el conjunto devuelto no concede permisos en la siguiente lectura', async () => {
        const rolId = await createTestRole(prisma, { permisos: ['CLIENTES:VER'] });
        const usuarioId = await createTestUser(prisma, { rolId });

        const primero = await getUserAccess(usuarioId);
        (primero.permisos as Set<string>).add('USUARIOS:CREAR');
        (primero.permisos as Set<string>).delete('CLIENTES:VER');
        if (primero.rol) {
            primero.rol.nombre = 'Alterado';
        }
        const segundo = await getUserAccess(usuarioId);

        expect([...segundo.permisos]).toEqual(['CLIENTES:VER']);
        expect(segundo.rol?.nombre).not.toBe('Alterado');
        expect(segundo.permisos).not.toBe(primero.permisos);
    });

    it('invalidateRolePermissions: ve el cambio de permisos del rol', async () => {
        const rolId = await createTestRole(prisma, { permisos: ['CLIENTES:VER', 'CLIENTES:EDITAR'] });
        const usuarioId = await createTestUser(prisma, { rolId });
        const otroUsuarioId = await createTestUser(prisma, { rolId });
        await getUserAccess(usuarioId);
        await getUserAccess(otroUsuarioId);

        await removeRolePermissionDirectly(rolId, 'CLIENTES', 'EDITAR');
        invalidateRolePermissions(rolId);

        expect((await getUserAccess(usuarioId)).permisos.has('CLIENTES:EDITAR')).toBe(false);
        expect((await getUserAccess(otroUsuarioId)).permisos.has('CLIENTES:EDITAR')).toBe(false);
    });

    it('invalidateRolePermissions no toca a los usuarios de otros roles', async () => {
        const rolA = await createTestRole(prisma, { permisos: ['CLIENTES:VER'] });
        const rolB = await createTestRole(prisma, { permisos: ['CLIENTES:VER', 'CLIENTES:EDITAR'] });
        const usuarioB = await createTestUser(prisma, { rolId: rolB });
        await getUserAccess(usuarioB);

        await removeRolePermissionDirectly(rolB, 'CLIENTES', 'EDITAR');
        invalidateRolePermissions(rolA);

        expect((await getUserAccess(usuarioB)).permisos.has('CLIENTES:EDITAR')).toBe(true);
    });

    it('invalidateUserPermissions: ve el cambio de rol del usuario', async () => {
        const conPermiso = await createTestRole(prisma, { permisos: ['MARCAS:VER'] });
        const sinPermiso = await createTestRole(prisma, { nombre: 'Rol sin nada' });
        const usuarioId = await createTestUser(prisma, { rolId: conPermiso });
        expect((await getUserAccess(usuarioId)).permisos.has('MARCAS:VER')).toBe(true);

        await prisma.usuario.update({ where: { id: BigInt(usuarioId) }, data: { rolId: BigInt(sinPermiso) } });
        invalidateUserPermissions(usuarioId);

        const acceso = await getUserAccess(usuarioId);
        expect(acceso.rol).toEqual({ id: sinPermiso, nombre: 'Rol sin nada' });
        expect(acceso.permisos.size).toBe(0);
    });

    it('invalidateAllPermissions: ve el cambio de todos', async () => {
        const rolId = await createTestRole(prisma, { permisos: ['CLIENTES:VER', 'CLIENTES:EDITAR'] });
        const usuarioId = await createTestUser(prisma, { rolId });
        await getUserAccess(usuarioId);

        await removeRolePermissionDirectly(rolId, 'CLIENTES', 'EDITAR');
        invalidateAllPermissions();

        expect((await getUserAccess(usuarioId)).permisos.has('CLIENTES:EDITAR')).toBe(false);
    });

    it('sin invalidar, un cambio directo en la base se ve a los 60 segundos y no antes', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-06T12:00:00Z'));
        const rolId = await createTestRole(prisma, { permisos: ['CLIENTES:VER', 'CLIENTES:EDITAR'] });
        const usuarioId = await createTestUser(prisma, { rolId });
        await getUserAccess(usuarioId);

        await removeRolePermissionDirectly(rolId, 'CLIENTES', 'EDITAR');

        vi.setSystemTime(new Date('2026-12-06T12:00:59.999Z'));
        expect((await getUserAccess(usuarioId)).permisos.has('CLIENTES:EDITAR')).toBe(true);
        vi.setSystemTime(new Date('2026-12-06T12:01:00.001Z'));
        expect((await getUserAccess(usuarioId)).permisos.has('CLIENTES:EDITAR')).toBe(false);
    });

    it('un fallo de Prisma se propaga, no se guarda y la siguiente lectura reintenta', async () => {
        const rolId = await createTestRole(prisma, { permisos: ['CLIENTES:VER'] });
        const usuarioId = await createTestUser(prisma, { rolId });
        const consulta = vi.spyOn(prisma.rol, 'findFirst').mockRejectedValueOnce(new Error('conexión caída'));

        await expect(getUserAccess(usuarioId)).rejects.toThrow('conexión caída');
        expect(countCachedUsers()).toBe(0);
        expect(consulta).toHaveBeenCalledTimes(1);

        const acceso = await getUserAccess(usuarioId);
        expect(acceso.permisos.has('CLIENTES:VER')).toBe(true);
    });
});
