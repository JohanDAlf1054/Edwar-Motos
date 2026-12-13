import { createServer, type AddressInfo, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setPostgresTestUrl } from '../../test-utils/postgres.js';

describe('prisma', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('exporta una única instancia de PrismaClient, que no abre conexión al importarse', async () => {
        vi.stubEnv('DATABASE_URL', 'postgresql://usuario:clave@localhost:5433/edwar');
        vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');

        const primera = await import('../prisma.js');
        const segunda = await import('../prisma.js');

        // Se comparan booleanos y tipos: la instancia es un Proxy que no pasa `instanceof`,
        // y los comparadores de Vitest lo recorren al formatearlo hasta desbordar la pila.
        expect(typeof primera.prisma.$queryRaw).toBe('function');
        expect(typeof primera.prisma.cliente.findMany).toBe('function');
        expect(segunda.prisma === primera.prisma).toBe(true);
    });
});

/** Cierres de lo que abre cada prueba; se ejecutan aunque la prueba falle. */
const pendientes: Array<() => unknown> = [];

/**
 * Importa `prisma.ts` desde cero, con una instancia nueva conectada a la URL indicada, y
 * anota su desconexión en `pendientes`.
 *
 * @param url - Valor de `DATABASE_URL` para esa instancia.
 * @returns El módulo `prisma.ts` recién evaluado.
 */
async function importPrismaWithUrl(url: string) {
    vi.resetModules();
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
    const modulo = await import('../prisma.js');
    pendientes.push(modulo.disconnectPrisma);
    return modulo;
}

/**
 * Abre un servidor TCP que acepta conexiones y nunca contesta, como un PostgreSQL colgado,
 * y anota su cierre en `pendientes`.
 *
 * @returns La URL de PostgreSQL que apunta a ese servidor.
 */
async function startSilentServer(): Promise<string> {
    const conexiones: Socket[] = [];
    const server = createServer((socket) => conexiones.push(socket));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    pendientes.push(() => {
        conexiones.forEach((socket) => socket.destroy());
        server.close();
    });

    return `postgresql://usuario:clave@localhost:${(server.address() as AddressInfo).port}/edwar`;
}

describe('pingPostgres y disconnectPrisma', () => {
    afterEach(async () => {
        // En orden inverso: primero se desconecta Prisma y después se cierra el servidor
        for (const cerrar of pendientes.splice(0).reverse()) {
            await cerrar();
        }
        vi.unstubAllEnvs();
    });

    it('pingPostgres se resuelve contra un PostgreSQL real', async () => {
        const { pingPostgres } = await importPrismaWithUrl(setPostgresTestUrl());

        await expect(pingPostgres()).resolves.toBeUndefined();
    });

    it('pingPostgres rechaza si no hay un servidor en la dirección', async () => {
        const { pingPostgres } = await importPrismaWithUrl('postgresql://usuario:clave@localhost:1/edwar');

        await expect(pingPostgres()).rejects.toThrow();
    });

    it('pingPostgres deja de esperar a los 5 segundos si el servidor no contesta', async () => {
        const { pingPostgres } = await importPrismaWithUrl(await startSilentServer());
        const inicio = Date.now();

        await expect(pingPostgres()).rejects.toThrow();

        // Margen de 100 ms por debajo: el reloj de los temporizadores no es exacto
        expect(Date.now() - inicio).toBeGreaterThanOrEqual(4900);
        expect(Date.now() - inicio).toBeLessThan(8000);
    }, 10_000);

    it('disconnectPrisma se puede llamar dos veces y después se puede volver a consultar', async () => {
        const { pingPostgres, disconnectPrisma } = await importPrismaWithUrl(setPostgresTestUrl());
        await pingPostgres();

        await disconnectPrisma();
        await expect(disconnectPrisma()).resolves.toBeUndefined();
        await expect(pingPostgres()).resolves.toBeUndefined();
    });
});
