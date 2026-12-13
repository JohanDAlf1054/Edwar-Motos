import { ACCIONES_BITACORA, MODULOS_BITACORA } from '@edwar-motos/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dropTestDatabase, openTestDatabase } from '../../../test-utils/mongo.js';
import { Bitacora } from '../bitacora.model.js';

/**
 * Construye los datos de un registro de bitácora válido.
 *
 * @param cambios - Campos que reemplazan a los del registro base.
 * @returns Los datos del registro.
 */
function buildLogData(cambios: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        modulo: 'ORDENES_SERVICIO',
        registroId: '6b0cfc9f06ee419cad3aafbf',
        registroEtiqueta: 'OS-2026-0001',
        registroEtiquetaBusqueda: 'os-2026-0001',
        usuarioId: 4,
        accion: 'CREACION',
        detalle: 'Orden registrada.',
        ...cambios,
    };
}

beforeAll(openTestDatabase);
afterAll(dropTestDatabase);
beforeEach(async () => {
    // La bitácora rechaza deleteMany: el vaciado de las pruebas usa el driver nativo, solo aquí
    await Bitacora.collection.deleteMany({});
});

describe('Bitacora', () => {
    it('guarda en la colección bitacora, con fecha automática y sin campo de versión', async () => {
        const registro = await Bitacora.create(buildLogData());

        expect(Bitacora.collection.collectionName).toBe('bitacora');
        expect(registro.fecha).toBeInstanceOf(Date);
        expect(registro.toObject()).not.toHaveProperty('__v');
    });

    it.each([
        ['modulo', 'CLIENTES'],
        ['accion', 'BORRADO'],
        ['registroEtiqueta', 'a'.repeat(121)],
        ['detalle', 'a'.repeat(2001)],
        ['usuarioId', undefined],
    ])('rechaza un valor inválido en %s', async (campo, valor) => {
        await expect(new Bitacora(buildLogData({ [campo]: valor })).validate()).rejects.toThrow(campo);
    });

    it.each([
        ['modulo', MODULOS_BITACORA],
        ['accion', ACCIONES_BITACORA],
    ])('acepta cada valor del ENUM compartido en %s', async (campo, valores) => {
        for (const valor of valores) {
            await expect(new Bitacora(buildLogData({ [campo]: valor })).validate()).resolves.toBeUndefined();
        }
    });

    it('acepta las longitudes máximas', async () => {
        const registro = new Bitacora(buildLogData({ registroEtiqueta: 'a'.repeat(120), detalle: 'a'.repeat(2000) }));

        await expect(registro.validate()).resolves.toBeUndefined();
    });

    it('impide aplicar dos veces el mismo evento de la bandeja de salida', async () => {
        await Bitacora.create(buildLogData({ eventoId: 1 }));

        await expect(Bitacora.create(buildLogData({ eventoId: 1 }))).rejects.toMatchObject({ code: 11000 });
    });

    it('admite varios registros sin eventoId', async () => {
        await Bitacora.create(buildLogData());
        await Bitacora.create(buildLogData());

        expect(await Bitacora.countDocuments()).toBe(2);
    });

    it('crea los índices del modelo de datos', async () => {
        const indices = await Bitacora.collection.indexes();

        expect(indices.map((indice) => JSON.stringify(indice.key)).sort()).toEqual([
            '{"_id":1}',
            '{"accion":1,"fecha":-1}',
            '{"eventoId":1}',
            '{"fecha":-1}',
            '{"modulo":1,"registroId":1,"fecha":-1}',
            '{"usuarioId":1,"fecha":-1}',
        ]);
    });
});

describe('Bitacora: solo escritura (HT-16)', () => {
    const MENSAJE = 'La bitácora es de solo escritura';

    /**
     * Guarda un registro y devuelve su documento junto con una función que comprueba que en la base
     * sigue tal como se guardó y que la colección no cambió de tamaño.
     *
     * @returns El documento y la comprobación de que no hubo cambios.
     */
    async function saveEntryAndGetCheck() {
        const registro = await Bitacora.create(buildLogData());
        await Bitacora.create(buildLogData({ registroId: '99', registroEtiqueta: 'Otro' }));
        const original = await Bitacora.findById(registro._id).lean();

        return {
            registro,
            expectUnchanged: async () => {
                expect(await Bitacora.findById(registro._id).lean()).toEqual(original);
                expect(await Bitacora.countDocuments()).toBe(2);
            },
        };
    }

    it('rechaza guardar de nuevo un registro modificado', async () => {
        const { registro, expectUnchanged } = await saveEntryAndGetCheck();
        registro.detalle = 'Detalle cambiado.';

        await expect(registro.save()).rejects.toThrow(MENSAJE);
        await expectUnchanged();
    });

    it('rechaza guardar de nuevo un registro sin cambios', async () => {
        const { registro, expectUnchanged } = await saveEntryAndGetCheck();

        await expect(registro.save()).rejects.toThrow(MENSAJE);
        await expectUnchanged();
    });

    it.each([
        ['Model.updateOne', (id: unknown) => Bitacora.updateOne({ _id: id }, { $set: { detalle: 'x' } })],
        ['Model.updateMany', () => Bitacora.updateMany({}, { $set: { detalle: 'x' } })],
        ['Model.findOneAndUpdate', (id: unknown) => Bitacora.findOneAndUpdate({ _id: id }, { $set: { detalle: 'x' } })],
        ['Model.findByIdAndUpdate', (id: unknown) => Bitacora.findByIdAndUpdate(id, { detalle: 'x' })],
        ['una actualización de la fecha', (id: unknown) => Bitacora.updateOne({ _id: id }, { fecha: new Date(0) })],
        ['Model.replaceOne', (id: unknown) => Bitacora.replaceOne({ _id: id }, buildLogData({ detalle: 'x' }) as never)],
        ['Model.findOneAndReplace', (id: unknown) => Bitacora.findOneAndReplace({ _id: id }, buildLogData({ detalle: 'x' }) as never)],
        ['Model.deleteOne', (id: unknown) => Bitacora.deleteOne({ _id: id })],
        ['Model.deleteMany', () => Bitacora.deleteMany({})],
        ['Model.findOneAndDelete', (id: unknown) => Bitacora.findOneAndDelete({ _id: id })],
        ['Model.findByIdAndDelete', (id: unknown) => Bitacora.findByIdAndDelete(id)],
    ])('rechaza %s y deja el registro como estaba', async (_nombre, operacion) => {
        const { registro, expectUnchanged } = await saveEntryAndGetCheck();

        await expect(operacion(registro._id)).rejects.toThrow(MENSAJE);
        await expectUnchanged();
    });

    it('rechaza doc.updateOne() y doc.deleteOne()', async () => {
        const { registro, expectUnchanged } = await saveEntryAndGetCheck();

        await expect(registro.updateOne({ $set: { detalle: 'x' } })).rejects.toThrow(MENSAJE);
        await expect(registro.deleteOne()).rejects.toThrow(MENSAJE);
        await expectUnchanged();
    });

    it.each([
        ['updateOne', (id: unknown) => ({ updateOne: { filter: { _id: id }, update: { $set: { detalle: 'x' } } } })],
        ['updateMany', () => ({ updateMany: { filter: {}, update: { $set: { detalle: 'x' } } } })],
        ['replaceOne', (id: unknown) => ({ replaceOne: { filter: { _id: id }, replacement: buildLogData() } })],
        ['deleteOne', (id: unknown) => ({ deleteOne: { filter: { _id: id } } })],
        ['deleteMany', () => ({ deleteMany: { filter: {} } })],
    ])('rechaza %s dentro de bulkWrite, aunque venga mezclada con una inserción', async (_nombre, crearOperacion) => {
        const { registro, expectUnchanged } = await saveEntryAndGetCheck();
        const inserción = { insertOne: { document: buildLogData({ registroId: '77' }) } };

        await expect(Bitacora.bulkWrite([crearOperacion(registro._id) as never])).rejects.toThrow(MENSAJE);
        await expect(Bitacora.bulkWrite([inserción as never, crearOperacion(registro._id) as never])).rejects.toThrow(MENSAJE);
        await expectUnchanged();
    });

    it('rechaza bulkSave de un registro modificado', async () => {
        const { registro, expectUnchanged } = await saveEntryAndGetCheck();
        registro.detalle = 'Detalle cambiado.';

        await expect(Bitacora.bulkSave([registro])).rejects.toThrow(MENSAJE);
        await expectUnchanged();
    });

    it.each([
        ['$out sobre la misma colección', (id: unknown) => [{ $match: { _id: id } }, { $out: 'bitacora' }]],
        ['$out que no encuentra nada, que vaciaría la colección', () => [{ $match: { registroId: 'nada' } }, { $out: 'bitacora' }]],
        ['$out hacia otra colección', () => [{ $out: 'otra_coleccion' }]],
        [
            '$merge que reemplaza registros existentes',
            () => [{ $set: { detalle: 'AGG' } }, { $merge: { into: 'bitacora', on: '_id', whenMatched: 'replace' } }],
        ],
        ['$merge hacia otra colección', () => [{ $merge: { into: 'otra_coleccion' } }]],
    ])('rechaza aggregate con %s y deja la bitácora como estaba', async (_nombre, crearPipeline) => {
        const { registro, expectUnchanged } = await saveEntryAndGetCheck();

        await expect(Bitacora.aggregate(crearPipeline(registro._id) as never)).rejects.toThrow(MENSAJE);
        await expectUnchanged();
    });

    it('permite las agregaciones de solo lectura', async () => {
        await saveEntryAndGetCheck();

        const porModulo = await Bitacora.aggregate([{ $group: { _id: '$modulo', total: { $sum: 1 } } }]);

        expect(porModulo).toEqual([{ _id: 'ORDENES_SERVICIO', total: 2 }]);
        expect(await Bitacora.aggregate([{ $match: { registroId: '99' } }, { $count: 'total' }])).toEqual([{ total: 1 }]);
    });

    it('permite agregar registros nuevos: create, new + save, insertMany y bulkWrite de inserciones', async () => {
        await Bitacora.create(buildLogData());
        await new Bitacora(buildLogData({ registroId: '2' })).save();
        await Bitacora.insertMany([buildLogData({ registroId: '3' })]);
        await Bitacora.bulkWrite([{ insertOne: { document: buildLogData({ registroId: '4' }) as never } }]);

        expect(await Bitacora.countDocuments()).toBe(4);
    });
});
