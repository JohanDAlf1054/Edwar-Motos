import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../../test-utils/postgres.js';
import { createTestSession, createTestUser } from '../../../test-utils/sesiones.js';

let url: string;
let prisma: typeof import('../../../db/prisma.js').prisma;
let disconnectPrisma: typeof import('../../../db/prisma.js').disconnectPrisma;
let findActiveSessionForToken: typeof import('../sesion.service.js').findActiveSessionForToken;
let findSessionById: typeof import('../sesion.repository.js').findSessionById;

const HORA_MS = 60 * 60 * 1000;

beforeAll(async () => {
    url = await createMigratedTestDatabase();
    // La instancia única de Prisma se importa ya apuntando a la base temporal
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
    ({ prisma, disconnectPrisma } = await import('../../../db/prisma.js'));
    ({ findActiveSessionForToken } = await import('../sesion.service.js'));
    ({ findSessionById } = await import('../sesion.repository.js'));
}, 30_000);

afterAll(async () => {
    await disconnectPrisma?.();
    if (url) {
        await dropPostgresTestDatabase(url);
    }
    vi.unstubAllEnvs();
}, 30_000);

describe('findSessionById', () => {
    it('devuelve los datos de la sesión con los ids como número', async () => {
        const usuarioId = await createTestUser(prisma);
        const sesionId = await createTestSession(prisma, usuarioId);

        const sesion = await findSessionById(sesionId);

        expect(sesion).toMatchObject({ id: sesionId, usuarioId, activa: true });
        expect(typeof sesion?.id).toBe('number');
        expect(typeof sesion?.usuarioId).toBe('number');
        expect(sesion?.venceEn).toBeInstanceOf(Date);
    });

    it('devuelve null si la sesión no existe', async () => {
        await expect(findSessionById(2_000_000_000)).resolves.toBeNull();
    });
});

describe('findActiveSessionForToken', () => {
    it('devuelve la sesión activa y vigente del usuario del token', async () => {
        const usuarioId = await createTestUser(prisma);
        const sesionId = await createTestSession(prisma, usuarioId);

        await expect(findActiveSessionForToken({ usuarioId, sesionId })).resolves.toMatchObject({
            id: sesionId,
            usuarioId,
        });
    });

    it('devuelve null con una sesión cerrada', async () => {
        const usuarioId = await createTestUser(prisma);
        const sesionId = await createTestSession(prisma, usuarioId, { activa: false });

        await expect(findActiveSessionForToken({ usuarioId, sesionId })).resolves.toBeNull();
    });

    it('devuelve null con una sesión que no existe', async () => {
        const usuarioId = await createTestUser(prisma);

        await expect(findActiveSessionForToken({ usuarioId, sesionId: 2_000_000_000 })).resolves.toBeNull();
    });

    it('devuelve null con una sesión vencida: iniciada hace más de 12 horas', async () => {
        const usuarioId = await createTestUser(prisma);
        const fechaInicio = new Date(Date.now() - 13 * HORA_MS);
        const sesionId = await createTestSession(prisma, usuarioId, {
            fechaInicio,
            venceEn: new Date(fechaInicio.getTime() + 12 * HORA_MS),
        });

        await expect(findActiveSessionForToken({ usuarioId, sesionId })).resolves.toBeNull();
    });

    it('acepta la sesión un instante antes de su vencimiento y la rechaza justo en él', async () => {
        const usuarioId = await createTestUser(prisma);
        const venceEn = new Date(Date.now() + HORA_MS);
        const sesionId = await createTestSession(prisma, usuarioId, { venceEn });

        await expect(
            findActiveSessionForToken({ usuarioId, sesionId }, new Date(venceEn.getTime() - 1)),
        ).resolves.toMatchObject({ id: sesionId });
        await expect(findActiveSessionForToken({ usuarioId, sesionId }, venceEn)).resolves.toBeNull();
    });

    it('usa el momento recibido y no el reloj real para decidir el vencimiento', async () => {
        const usuarioId = await createTestUser(prisma);
        const sesionId = await createTestSession(prisma, usuarioId);
        const dentroDe13Horas = new Date(Date.now() + 13 * HORA_MS);

        await expect(findActiveSessionForToken({ usuarioId, sesionId }, dentroDe13Horas)).resolves.toBeNull();
    });

    it('devuelve null si la sesión es de otro usuario que el del token', async () => {
        const dueno = await createTestUser(prisma);
        const otro = await createTestUser(prisma);
        const sesionId = await createTestSession(prisma, dueno);

        await expect(findActiveSessionForToken({ usuarioId: otro, sesionId })).resolves.toBeNull();
    });

    it('acepta la sesión activa de un usuario inactivo: el corte es al rechazar la renovación', async () => {
        const usuarioId = await createTestUser(prisma, { estado: 'INACTIVO' });
        const sesionId = await createTestSession(prisma, usuarioId);

        await expect(findActiveSessionForToken({ usuarioId, sesionId })).resolves.toMatchObject({ id: sesionId });
    });

    it('distingue dos sesiones del mismo usuario: una cerrada no afecta a la otra', async () => {
        const usuarioId = await createTestUser(prisma);
        const cerrada = await createTestSession(prisma, usuarioId, { activa: false });
        const abierta = await createTestSession(prisma, usuarioId);

        await expect(findActiveSessionForToken({ usuarioId, sesionId: cerrada })).resolves.toBeNull();
        await expect(findActiveSessionForToken({ usuarioId, sesionId: abierta })).resolves.toMatchObject({
            id: abierta,
        });
    });

    it.each([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, 2 ** 62])(
        'devuelve null, sin lanzar, con un id de sesión muy grande (%s)',
        async (sesionId) => {
            const usuarioId = await createTestUser(prisma);

            await expect(findActiveSessionForToken({ usuarioId, sesionId })).resolves.toBeNull();
        },
    );

    it('propaga el error de PostgreSQL y no devuelve null cuando no puede comprobar la sesión', async () => {
        const consulta = vi.spyOn(prisma.sesion, 'findUnique').mockRejectedValueOnce(new Error('conexión caída'));

        await expect(findActiveSessionForToken({ usuarioId: 1, sesionId: 1 })).rejects.toThrow('conexión caída');
        consulta.mockRestore();
    });
});
