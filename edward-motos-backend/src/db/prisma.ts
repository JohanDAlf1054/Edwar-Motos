import { PrismaPg } from '@prisma/adapter-pg';
import { env } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';

// `pg` no limita por defecto el tiempo para abrir una conexión; se fija en 5 s. Solo cubre la
// apertura: una consulta sobre una conexión ya abierta que deja de responder no tiene límite
// y sigue ocupando el pool (`query_timeout` se decidirá cuando existan consultas reales)
const adapter = new PrismaPg({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5000 });

/**
 * Instancia única de PrismaClient para toda la API, conectada a PostgreSQL
 * mediante el adaptador `@prisma/adapter-pg` y `env.DATABASE_URL`.
 * La caché de módulos ESM garantiza que solo exista una; no se crean otras.
 */
export const prisma = new PrismaClient({ adapter });

/**
 * Comprueba que PostgreSQL responde ejecutando `SELECT 1`. No depende de que haya tablas.
 *
 * @returns Una promesa que se resuelve si la consulta responde.
 * @throws Si no se puede conectar con PostgreSQL o la consulta falla.
 */
export async function pingPostgres(): Promise<void> {
    await prisma.$queryRaw`SELECT 1`;
}

/**
 * Cierra la conexión de Prisma y su pool de PostgreSQL, esperando las consultas en curso.
 * Si no hay conexión abierta, no hace nada.
 *
 * @returns Una promesa que se resuelve cuando la conexión queda cerrada.
 */
export async function disconnectPrisma(): Promise<void> {
    await prisma.$disconnect();
}
