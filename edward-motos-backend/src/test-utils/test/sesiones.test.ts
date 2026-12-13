import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../postgres.js';
import { createTestRole, createTestUser } from '../sesiones.js';

let url: string;
let prisma: typeof import('../../db/prisma.js').prisma;
let disconnectPrisma: typeof import('../../db/prisma.js').disconnectPrisma;

beforeAll(async () => {
    url = await createMigratedTestDatabase();
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
    ({ prisma, disconnectPrisma } = await import('../../db/prisma.js'));
}, 30_000);

afterAll(async () => {
    await disconnectPrisma?.();
    if (url) {
        await dropPostgresTestDatabase(url);
    }
    vi.unstubAllEnvs();
}, 30_000);

/**
 * Lee las claves `MODULO:ACCION` que tiene un rol en la base de la prueba.
 *
 * @param rolId - Id del rol.
 * @returns Las claves, ordenadas.
 */
async function readRolePermissions(rolId: number): Promise<string[]> {
    const filas = await prisma.rolPermiso.findMany({
        where: { rolId: BigInt(rolId) },
        select: { permiso: { select: { modulo: true, accion: true } } },
    });
    return filas.map((fila) => `${fila.permiso.modulo}:${fila.permiso.accion}`).sort();
}

describe('createTestRole', () => {
    it('crea un rol con exactamente los permisos pedidos', async () => {
        const rolId = await createTestRole(prisma, { permisos: ['CLIENTES:VER', 'CLIENTES:EDITAR', 'MARCAS:VER'] });

        expect(typeof rolId).toBe('number');
        await expect(readRolePermissions(rolId)).resolves.toEqual(['CLIENTES:EDITAR', 'CLIENTES:VER', 'MARCAS:VER']);
    });

    it('crea un rol sin permisos si no se piden', async () => {
        const rolId = await createTestRole(prisma);

        await expect(readRolePermissions(rolId)).resolves.toEqual([]);
    });

    it('dos llamadas con los mismos permisos no chocan con la llave única de permiso', async () => {
        const primero = await createTestRole(prisma, { permisos: ['BITACORA:VER'] });
        const segundo = await createTestRole(prisma, { permisos: ['BITACORA:VER'] });

        expect(segundo).not.toBe(primero);
        await expect(readRolePermissions(segundo)).resolves.toEqual(['BITACORA:VER']);
        await expect(prisma.permiso.count({ where: { modulo: 'BITACORA', accion: 'VER' } })).resolves.toBe(1);
    });

    it('ignora una clave repetida en la lista', async () => {
        const rolId = await createTestRole(prisma, { permisos: ['ROLES:VER', 'ROLES:VER'] });

        await expect(readRolePermissions(rolId)).resolves.toEqual(['ROLES:VER']);
    });

    it('usa el nombre pedido', async () => {
        const rolId = await createTestRole(prisma, { nombre: 'Rol con nombre propio' });
        const rol = await prisma.rol.findUnique({ where: { id: BigInt(rolId) } });

        expect(rol?.nombre).toBe('Rol con nombre propio');
    });
});

describe('createTestUser', () => {
    it('sin rolId usa el rol de relleno, que no tiene permisos', async () => {
        const usuarioId = await createTestUser(prisma);
        const usuario = await prisma.usuario.findUnique({
            where: { id: BigInt(usuarioId) },
            include: { rol: { include: { permisos: true } } },
        });

        expect(usuario?.rol.nombre).toBe('Rol de prueba de sesiones');
        expect(usuario?.rol.permisos).toHaveLength(0);
        expect(usuario?.estado).toBe('ACTIVO');
    });

    it('con rolId usa ese rol', async () => {
        const rolId = await createTestRole(prisma, { permisos: ['CLIENTES:VER'] });
        const usuarioId = await createTestUser(prisma, { rolId });
        const usuario = await prisma.usuario.findUnique({ where: { id: BigInt(usuarioId) } });

        expect(Number(usuario?.rolId)).toBe(rolId);
    });

    it('conserva la opción del estado', async () => {
        const usuarioId = await createTestUser(prisma, { estado: 'INACTIVO' });
        const usuario = await prisma.usuario.findUnique({ where: { id: BigInt(usuarioId) } });

        expect(usuario?.estado).toBe('INACTIVO');
    });

    it('falla si el rol pedido no existe', async () => {
        await expect(createTestUser(prisma, { rolId: 2_000_000_000 })).rejects.toThrow();
    });
});
