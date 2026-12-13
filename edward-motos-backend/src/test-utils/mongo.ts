import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const URI_LOCAL = 'mongodb://localhost:27017/?replicaSet=rs0'; // el de infra/docker-compose.yml

/**
 * Conecta las pruebas a una base temporal y única de MongoDB, con los índices de los modelos
 * ya importados. Requiere el replica set levantado (`pnpm db:up`).
 *
 * @returns Una promesa que se resuelve cuando la base está lista.
 * @throws Si MongoDB no responde en 5 segundos o no se puede crear un índice.
 */
export async function openTestDatabase(): Promise<void> {
    process.env.MONGODB_URI ??= URI_LOCAL;
    // env.ts exige DATABASE_URL, aunque estas pruebas no usan PostgreSQL
    process.env.DATABASE_URL ??= 'postgresql://usuario:clave@localhost:5433/edwar';

    // Importación diferida: env.ts valida las variables al evaluarse
    const { connectMongo } = await import('../db/mongo.js');
    await connectMongo({ dbName: `prueba_${randomUUID().slice(0, 8)}`, serverSelectionTimeoutMS: 5000 });
}

/**
 * Borra la base temporal de las pruebas y cierra la conexión.
 *
 * @returns Una promesa que se resuelve al terminar.
 */
export async function dropTestDatabase(): Promise<void> {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
}
