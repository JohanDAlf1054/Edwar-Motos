import { MENSAJE_NO_AUTENTICADO, perfilPropioSchema } from '@edwar-motos/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../../test-utils/postgres.js';
import { createTestRole, createTestUser } from '../../../test-utils/sesiones.js';

let url: string;
let prisma: typeof import('../../../db/prisma.js').prisma;
let disconnectPrisma: typeof import('../../../db/prisma.js').disconnectPrisma;
let findOwnProfile: typeof import('../usuario.service.js').findOwnProfile;
let findUserProfileById: typeof import('../usuario.repository.js').findUserProfileById;
let ApiError: typeof import('../../../errors/api-error.js').ApiError;
let invalidateAllPermissions: typeof import('../../roles/index.js').invalidateAllPermissions;

beforeAll(async () => {
    url = await createMigratedTestDatabase();
    // La instancia única de Prisma se importa ya apuntando a la base temporal
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
    ({ prisma, disconnectPrisma } = await import('../../../db/prisma.js'));
    ({ findOwnProfile } = await import('../usuario.service.js'));
    ({ findUserProfileById } = await import('../usuario.repository.js'));
    ({ ApiError } = await import('../../../errors/api-error.js'));
    ({ invalidateAllPermissions } = await import('../../roles/index.js'));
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
    vi.restoreAllMocks();
});

describe('findUserProfileById', () => {
    it('devuelve solo los cuatro datos del perfil, con el id como número', async () => {
        const usuarioId = await createTestUser(prisma);

        const perfil = await findUserProfileById(usuarioId);

        expect(perfil).toEqual({
            id: usuarioId,
            nombre: 'Usuario de prueba',
            correo: expect.stringMatching(/^prueba-.*@ejemplo\.com$/),
            requiereCambioContrasena: true,
        });
        expect(typeof perfil?.id).toBe('number');
    });

    it('devuelve null si el usuario no existe', async () => {
        await expect(findUserProfileById(2_000_000_000)).resolves.toBeNull();
    });

    it('propaga un fallo de PostgreSQL', async () => {
        vi.spyOn(prisma.usuario, 'findUnique').mockRejectedValueOnce(new Error('conexión caída'));

        await expect(findUserProfileById(1)).rejects.toThrow('conexión caída');
    });
});

describe('findOwnProfile', () => {
    it('arma el usuario, el rol y los permisos en el orden del catálogo', async () => {
        const rolId = await createTestRole(prisma, {
            nombre: 'Técnico de prueba',
            permisos: ['ORDENES_SERVICIO:EDITAR', 'CLIENTES:VER', 'ORDENES_SERVICIO:VER'],
        });
        const usuarioId = await createTestUser(prisma, { rolId });
        await prisma.usuario.update({ where: { id: BigInt(usuarioId) }, data: { requiereCambioContrasena: false } });

        const perfil = await findOwnProfile(usuarioId);

        expect(perfil.usuario).toMatchObject({ id: usuarioId, nombre: 'Usuario de prueba', requiereCambioContrasena: false });
        expect(perfil.rol).toEqual({ id: rolId, nombre: 'Técnico de prueba' });
        expect(perfil.permisos).toEqual(['ORDENES_SERVICIO:VER', 'ORDENES_SERVICIO:EDITAR', 'CLIENTES:VER']);
        expect(perfilPropioSchema.safeParse(perfil).success).toBe(true);
    });

    it('un rol sin permisos da la lista vacía', async () => {
        const usuarioId = await createTestUser(prisma);

        const perfil = await findOwnProfile(usuarioId);

        expect(perfil.permisos).toEqual([]);
        expect(perfil.rol.nombre).toBe('Rol de prueba de sesiones');
    });

    it('un usuario con contraseña temporal lo indica', async () => {
        const usuarioId = await createTestUser(prisma);

        const perfil = await findOwnProfile(usuarioId);

        expect(perfil.usuario.requiereCambioContrasena).toBe(true);
    });

    it('lanza NO_AUTENTICADO con el mensaje fijo si el usuario no existe', async () => {
        const error = await findOwnProfile(2_000_000_000).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ApiError);
        expect(error).toMatchObject({ codigo: 'NO_AUTENTICADO', message: MENSAJE_NO_AUTENTICADO });
    });

    it('propaga un fallo de PostgreSQL al leer el usuario y no devuelve datos', async () => {
        const usuarioId = await createTestUser(prisma);
        vi.spyOn(prisma.usuario, 'findUnique').mockRejectedValueOnce(new Error('conexión caída'));

        await expect(findOwnProfile(usuarioId)).rejects.toThrow('conexión caída');
    });

    it('propaga un fallo de PostgreSQL al leer el rol y no devuelve datos', async () => {
        const usuarioId = await createTestUser(prisma);
        vi.spyOn(prisma.rol, 'findFirst').mockRejectedValueOnce(new Error('conexión caída'));

        await expect(findOwnProfile(usuarioId)).rejects.toThrow('conexión caída');
    });
});
