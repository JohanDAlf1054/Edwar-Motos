import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDatabase, openTestDatabase } from '../../../test-utils/mongo.js';
import { Contador } from '../contador.model.js';

beforeAll(openTestDatabase);
afterAll(dropTestDatabase);

describe('Contador', () => {
    it('usa la colección contadores y empieza en cero, sin campo de versión', async () => {
        await Contador.create({ _id: 'OS-2025' });

        expect(Contador.collection.collectionName).toBe('contadores');
        expect(await Contador.findById('OS-2025').lean()).toEqual({ _id: 'OS-2025', ultimo: 0 });
    });

    it('crea el contador del año en el primer incremento y luego lo aumenta de uno en uno', async () => {
        const incrementar = () =>
            Contador.findOneAndUpdate(
                { _id: 'OS-2026' },
                { $inc: { ultimo: 1 } },
                { upsert: true, returnDocument: 'after' },
            );

        expect((await incrementar())?.ultimo).toBe(1);
        expect((await incrementar())?.ultimo).toBe(2);
    });

    it('exige el _id', async () => {
        await expect(new Contador({}).validate()).rejects.toThrow('_id');
    });
});
