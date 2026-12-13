import mongoose, { Schema } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Contador } from '../../modules/ordenes-servicio/contador.model.js';
import { dropTestDatabase, openTestDatabase } from '../../test-utils/mongo.js';

const Prueba = mongoose.model('Prueba', new Schema({ codigo: { type: String, unique: true } }));

describe('connectMongo y disconnectMongo', () => {
    beforeAll(openTestDatabase);
    afterAll(dropTestDatabase);
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('conecta y crea los índices de los modelos importados', async () => {
        const indices = await Prueba.collection.indexes();

        expect(mongoose.connection.readyState).toBe(mongoose.ConnectionStates.connected);
        expect(indices.map((indice) => indice.name)).toContain('codigo_1');
    });

    it('pingMongo se resuelve con la conexión abierta', async () => {
        const { pingMongo } = await import('../mongo.js');

        await expect(pingMongo()).resolves.toBeUndefined();
    });

    it('pingMongo rechaza de inmediato con la conexión cerrada', async () => {
        const { connectMongo, disconnectMongo, pingMongo } = await import('../mongo.js');
        const { name } = mongoose.connection;
        await disconnectMongo();

        try {
            await expect(pingMongo()).rejects.toThrow('No hay conexión con MongoDB.');
        } finally {
            await connectMongo({ dbName: name });
        }
    });

    it('pingMongo propaga el error si el servidor no responde al ping', async () => {
        const { pingMongo } = await import('../mongo.js');
        const falla = new Error('sin primario');
        vi.spyOn(mongoose.connection.db!, 'admin').mockReturnValue({
            command: () => Promise.reject(falla),
        } as never);

        await expect(pingMongo()).rejects.toBe(falla);
    });

    it('disconnectMongo cierra la conexión y se puede llamar dos veces', async () => {
        const { connectMongo, disconnectMongo } = await import('../mongo.js');
        const { name } = mongoose.connection;

        await disconnectMongo();
        await disconnectMongo();
        expect(mongoose.connection.readyState).toBe(mongoose.ConnectionStates.disconnected);

        await connectMongo({ dbName: name });
    });

    it('cierra la conexión y relanza el error si un índice no se puede crear', async () => {
        const { connectMongo, disconnectMongo } = await import('../mongo.js');
        const { name } = mongoose.connection;
        await mongoose.connection.collection('duplicados').insertMany([{ codigo: 'a' }, { codigo: 'a' }]);
        await disconnectMongo();
        // El modelo se registra sin conexión: su índice único se intenta crear al conectar
        mongoose.model('Duplicado', new Schema({ codigo: { type: String, unique: true } }, { collection: 'duplicados' }));

        await expect(connectMongo({ dbName: name })).rejects.toMatchObject({ code: 11000 });
        expect(mongoose.connection.readyState).toBe(mongoose.ConnectionStates.disconnected);

        mongoose.deleteModel('Duplicado');
        await connectMongo({ dbName: name });
    });

    it('lanza si MongoDB no responde', async () => {
        const { connectMongo, disconnectMongo } = await import('../mongo.js');
        const { name } = mongoose.connection;
        await disconnectMongo();

        await expect(
            connectMongo({ dbName: name, replicaSet: 'inexistente', serverSelectionTimeoutMS: 500 }),
        ).rejects.toThrow();

        await disconnectMongo();
        await connectMongo({ dbName: name });
    });
});

describe('sanitizeFilter (inyección de operadores NoSQL)', () => {
    beforeAll(async () => {
        await openTestDatabase();
        await Contador.create([
            { _id: 'OS-2090', ultimo: 5 },
            { _id: 'OS-2091', ultimo: 7 },
        ]);
    });
    afterAll(dropTestDatabase);

    it('queda activado para toda la aplicación al cargar src/db/mongo.ts', () => {
        expect(mongoose.get('sanitizeFilter')).toBe(true);
    });

    it('un operador recibido como dato no actúa como operador: la consulta falla en vez de devolver todo', async () => {
        await expect(Contador.find({ ultimo: { $ne: null } })).rejects.toThrow(mongoose.Error.CastError);
        await expect(Contador.find({ _id: { $gt: '' } })).rejects.toThrow(mongoose.Error.CastError);
    });

    it('un valor literal sigue funcionando', async () => {
        const encontrados = await Contador.find({ _id: 'OS-2090' });

        expect(encontrados.map((contador) => contador.ultimo)).toEqual([5]);
    });

    it('mongoose.trusted permite un operador a propósito', async () => {
        const encontrados = await Contador.find({ ultimo: mongoose.trusted({ $ne: null }) });

        expect(encontrados).toHaveLength(2);
    });

    it('no afecta a los documentos de actualización ($inc)', async () => {
        const actualizado = await Contador.findOneAndUpdate({ _id: 'OS-2091' }, { $inc: { ultimo: 1 } }, { returnDocument: 'after' });

        expect(actualizado?.ultimo).toBe(8);
    });
});
