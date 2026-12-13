import mongoose, { type ConnectOptions } from 'mongoose';
import { env } from '../config/env.js';

// Defensa contra la inyección de operadores NoSQL: con `sanitizeFilter`, Mongoose envuelve en `$eq`
// todo objeto que llegue a un filtro, así que `{ correo: { $ne: null } }` se busca como un valor
// literal y no como el operador `$ne`. Solo afecta a los filtros, no a los documentos de
// actualización (`$inc` sigue funcionando). Un filtro que necesite un operador a propósito
// (`$in`, rangos de fecha) lo declara con `mongoose.trusted({ ... })`, que se revisa en el PR.
mongoose.set('sanitizeFilter', true);

/**
 * Conecta la conexión por defecto de Mongoose a `env.MONGODB_URI` y espera a que cada modelo
 * ya importado tenga creadas su colección y sus índices. Los modelos que se importen después
 * de llamarla no se esperan.
 *
 * @param options - Opciones de conexión de Mongoose; por ejemplo, `dbName` para usar otra base.
 * @returns Una promesa que se resuelve cuando la conexión y los índices están listos.
 * @throws Si no se puede conectar con MongoDB, o si un índice no se puede crear (por ejemplo,
 *   porque los datos existentes lo incumplen); en ese caso cierra la conexión antes de lanzar.
 */
export async function connectMongo(options: ConnectOptions = {}): Promise<void> {
    await mongoose.connect(env.MONGODB_URI, options);

    try {
        await Promise.all(Object.values(mongoose.models).map((modelo) => modelo.init()));
    } catch (error) {
        await mongoose.disconnect();
        throw error;
    }
}

/**
 * Comprueba que MongoDB responde enviando un `ping` por la conexión de Mongoose.
 *
 * @returns Una promesa que se resuelve si el servidor responde.
 * @throws {Error} Si la conexión no está abierta; así no se espera a que Mongoose reconecte.
 *   También propaga el error de MongoDB si el `ping` falla.
 */
export async function pingMongo(): Promise<void> {
    const { readyState, db } = mongoose.connection;
    if (readyState !== mongoose.ConnectionStates.connected || !db) {
        throw new Error('No hay conexión con MongoDB.');
    }

    await db.admin().command({ ping: 1 });
}

/**
 * Cierra la conexión de Mongoose. Si no hay conexión abierta, no hace nada.
 *
 * @returns Una promesa que se resuelve cuando la conexión queda cerrada.
 */
export async function disconnectMongo(): Promise<void> {
    await mongoose.disconnect();
}
