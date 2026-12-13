import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runSeed = vi.fn<(client: unknown, opciones: unknown) => Promise<void>>();
const disconnectPrisma = vi.fn<() => Promise<void>>();
const clienteSimulado = {};

/**
 * Ejecuta el punto de entrada de la semilla desde cero, con la carga y la conexión simuladas.
 * El script hace su trabajo al importarse.
 *
 * @returns Una promesa que se resuelve cuando el script termina.
 * @throws Si el módulo no se puede evaluar.
 */
async function runSeedScript(): Promise<void> {
    vi.resetModules();
    vi.doMock('../../db/prisma.js', () => ({ prisma: clienteSimulado, disconnectPrisma }));
    vi.doMock('../../seed/seed.js', async (importOriginal) => ({
        ...(await importOriginal<typeof import('../../seed/seed.js')>()),
        runSeed,
    }));
    await import('../seed.js');
}

describe('scripts/seed', () => {
    let codigoPrevio: typeof process.exitCode;

    beforeEach(() => {
        codigoPrevio = process.exitCode;
        runSeed.mockReset().mockResolvedValue(undefined);
        disconnectPrisma.mockReset().mockResolvedValue(undefined);
        // Una de estas pruebas simula producción, donde env.ts rechaza las claves «prueba-…»;
        // se genera para no dejar en git una clave de aspecto real
        vi.stubEnv('JWT_SECRET', randomBytes(48).toString('base64url'));
        vi.stubEnv('DATABASE_URL', 'postgresql://usuario:clave@localhost:5433/edwar');
        vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
        vi.stubEnv('ADMIN_NOMBRE', 'Ana Pérez');
        vi.stubEnv('ADMIN_IDENTIFICACION', '1052345678');
        vi.stubEnv('ADMIN_CORREO', 'ana@correo.com');
    });

    afterEach(() => {
        // Si quedara en 1, Vitest terminaría con error aunque las pruebas pasen
        process.exitCode = codigoPrevio;
        vi.doUnmock('../../db/prisma.js');
        vi.doUnmock('../../seed/seed.js');
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it.each([
        ['production', true],
        ['development', false],
        ['test', false],
    ])('con NODE_ENV=%s carga con esProduccion=%s y las variables del Administrador', async (ambiente, esperado) => {
        vi.stubEnv('NODE_ENV', ambiente);

        await runSeedScript();

        expect(runSeed).toHaveBeenCalledExactlyOnceWith(clienteSimulado, {
            administrador: expect.objectContaining({
                ADMIN_NOMBRE: 'Ana Pérez',
                ADMIN_IDENTIFICACION: '1052345678',
                ADMIN_CORREO: 'ana@correo.com',
            }),
            esProduccion: esperado,
        });
        expect(process.exitCode).toBe(codigoPrevio);
        expect(disconnectPrisma).toHaveBeenCalledOnce();
    });

    it('si la carga falla, escribe el motivo, sale con código 1 y cierra la conexión', async () => {
        runSeed.mockRejectedValue(new Error('falló la consulta'));
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});

        await runSeedScript();

        expect(error).toHaveBeenCalledWith('Falló la carga de datos iniciales:', 'falló la consulta');
        expect(process.exitCode).toBe(1);
        expect(disconnectPrisma).toHaveBeenCalledOnce();
    });
});
