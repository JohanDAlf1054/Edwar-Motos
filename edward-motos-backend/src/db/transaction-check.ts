import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { Contador } from '../modules/ordenes-servicio/contador.model.js';

/**
 * Confirma que MongoDB admite transacciones sobre el replica set esperado: una transacción
 * confirmada debe persistir y una abortada debe revertirse, que es lo que exige la numeración
 * de órdenes sin huecos. Trabaja sobre un contador temporal de la base conectada y lo borra al terminar.
 * Necesita la conexión abierta con `connectMongo`.
 *
 * @param expectedReplicaSet - Nombre del replica set que debe responder.
 * @returns Una promesa que se resuelve si todas las comprobaciones pasan.
 * @throws {Error} Si no hay conexión, si el servidor no pertenece al replica set esperado,
 *   si la transacción confirmada no persiste o si la abortada no se revierte. También propaga
 *   los errores de MongoDB, por ejemplo cuando el servidor no admite transacciones.
 */
export async function verifyMongoTransaction(expectedReplicaSet = 'rs0'): Promise<void> {
    const baseDeDatos = mongoose.connection.db;
    if (!baseDeDatos) {
        throw new Error('No hay conexión con MongoDB.');
    }

    const { setName } = await baseDeDatos.admin().command({ hello: 1 });
    if (setName !== expectedReplicaSet) {
        throw new Error(`Se esperaba el replica set «${expectedReplicaSet}» y el servidor informa «${setName}».`);
    }

    const id = `VERIFICACION-${randomUUID()}`;
    const fallaIntencional = new Error('Falla intencional para abortar la transacción');

    try {
        await mongoose.connection.transaction(async (session) => {
            await Contador.findOneAndUpdate(
                { _id: id },
                { $inc: { ultimo: 1 } },
                { upsert: true, returnDocument: 'after', session },
            );
        });
        const confirmado = await Contador.findById(id).lean();
        if (confirmado?.ultimo !== 1) {
            throw new Error('La transacción confirmada no quedó guardada.');
        }

        try {
            await mongoose.connection.transaction(async (session) => {
                await Contador.updateOne({ _id: id }, { $inc: { ultimo: 1 } }, { session });
                throw fallaIntencional;
            });
        } catch (error) {
            if (error !== fallaIntencional) {
                throw error;
            }
        }
        const revertido = await Contador.findById(id).lean();
        if (revertido?.ultimo !== 1) {
            throw new Error('La transacción abortada no se revirtió.');
        }
    } finally {
        await Contador.deleteOne({ _id: id });
    }
}
