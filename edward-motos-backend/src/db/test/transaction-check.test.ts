import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Contador } from '../../modules/ordenes-servicio/contador.model.js';
import { dropTestDatabase, openTestDatabase } from '../../test-utils/mongo.js';
import { verifyMongoTransaction } from '../transaction-check.js';

describe('verifyMongoTransaction', () => {
    beforeAll(openTestDatabase);
    afterAll(dropTestDatabase);
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('confirma commit y rollback en rs0 sin dejar datos', async () => {
        await expect(verifyMongoTransaction()).resolves.toBeUndefined();
        expect(await Contador.countDocuments()).toBe(0);
    });

    it('lanza si el servidor pertenece a otro replica set', async () => {
        await expect(verifyMongoTransaction('otro')).rejects.toThrow('Se esperaba el replica set «otro»');
    });

    it('lanza si la transacción confirmada no queda guardada', async () => {
        vi.spyOn(mongoose.connection, 'transaction').mockResolvedValue(undefined as never);

        await expect(verifyMongoTransaction()).rejects.toThrow('no quedó guardada');
    });

    it('lanza si la transacción abortada no se revierte, y borra el contador', async () => {
        const real = mongoose.connection.transaction.bind(mongoose.connection);
        vi.spyOn(mongoose.connection, 'transaction')
            .mockImplementationOnce(real)
            .mockImplementationOnce(async () => {
                await Contador.updateOne({}, { $inc: { ultimo: 1 } });
                return undefined as never;
            });

        await expect(verifyMongoTransaction()).rejects.toThrow('no se revirtió');
        expect(await Contador.countDocuments()).toBe(0);
    });

    it('propaga un error distinto de la falla intencional en la transacción abortada, y borra el contador', async () => {
        const real = mongoose.connection.transaction.bind(mongoose.connection);
        vi.spyOn(mongoose.connection, 'transaction')
            .mockImplementationOnce(real)
            .mockRejectedValueOnce(new Error('conexión perdida'));

        await expect(verifyMongoTransaction()).rejects.toThrow('conexión perdida');
        expect(await Contador.countDocuments()).toBe(0);
    });

    it('propaga los errores de MongoDB', async () => {
        vi.spyOn(mongoose.connection, 'transaction').mockRejectedValue(new Error('sin transacciones'));

        await expect(verifyMongoTransaction()).rejects.toThrow('sin transacciones');
    });

    it('lanza si no hay conexión', async () => {
        vi.spyOn(mongoose.connection, 'db', 'get').mockReturnValue(undefined);

        await expect(verifyMongoTransaction()).rejects.toThrow('No hay conexión');
    });
});
