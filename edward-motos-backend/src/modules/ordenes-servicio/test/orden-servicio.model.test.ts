import {
    ESTADOS_ABIERTOS,
    ESTADOS_PROCEDIMIENTO,
    MOMENTOS_EVIDENCIA,
    TIPOS_ARCHIVO,
    TIPOS_PROCEDIMIENTO,
} from '@edwar-motos/shared';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dropTestDatabase, openTestDatabase } from '../../../test-utils/mongo.js';
import { buildOrderData } from '../../../test-utils/orden-servicio.js';
import { OrdenServicio } from '../orden-servicio.model.js';

const PROCEDIMIENTO = { tipo: 'CATALOGO', nombre: 'Cambio de aceite' };
const SOLO_CON_SAVE = /solo se puede cambiar con save/;

/**
 * Valida en memoria una orden construida con los cambios indicados.
 *
 * @param cambios - Campos que reemplazan a los de la orden base.
 * @returns Las rutas con error de validación, o una lista vacía si la orden es válida.
 * @throws Si la validación falla por algo distinto de un `ValidationError`.
 */
async function collectInvalidPaths(cambios: Record<string, unknown>): Promise<string[]> {
    try {
        await new OrdenServicio(buildOrderData(cambios)).validate();
        return [];
    } catch (error) {
        if (error instanceof mongoose.Error.ValidationError) {
            return Object.keys(error.errors);
        }
        throw error;
    }
}

/**
 * Repite un elemento para armar listas del tamaño que pide cada límite.
 *
 * @param cantidad - Número de evidencias.
 * @returns La lista de evidencias.
 */
function buildEvidences(cantidad: number) {
    return Array.from({ length: cantidad }, (_, i) => ({
        momento: 'RECEPCION',
        tipoArchivo: 'FOTO',
        clave: `ordenes/foto-${i}.jpg`,
        tamanoBytes: 1000,
    }));
}

beforeAll(openTestDatabase);
afterAll(dropTestDatabase);
beforeEach(async () => {
    await OrdenServicio.deleteMany({});
});

describe('esquema de OrdenServicio', () => {
    it('acepta una orden válida y aplica los valores iniciales', async () => {
        const orden = await OrdenServicio.create(buildOrderData());

        expect(orden.estado).toBe('RECIBIDA');
        expect(orden.abierta).toBe(true);
        expect(orden.procedimientos[0]?.estado).toBe('SIN_REALIZAR');
        expect(orden.cliente.id).toBe(1);
        expect(orden.get('version')).toBe(0);
        expect(orden.repuestosUtilizados).toHaveLength(0);
        expect(orden.cobrosServicioTecnico).toHaveLength(0);
    });

    it.each([
        ['numeroOrden con menos de cuatro dígitos', { numeroOrden: 'OS-2026-001' }, 'numeroOrden'],
        ['estado desconocido', { estado: 'ABIERTA' }, 'estado'],
        ['kilometraje negativo', { kilometraje: -1 }, 'kilometraje'],
        ['kilometraje con decimales', { kilometraje: 1.5 }, 'kilometraje'],
        ['abonoInicial en cero', { abonoInicial: 0 }, 'abonoInicial'],
        ['manoDeObra en cero', { manoDeObra: 0 }, 'manoDeObra'],
        ['total negativo', { total: -1 }, 'total'],
        ['saldo con decimales', { saldo: 0.5 }, 'saldo'],
        ['motivo de más de 500 caracteres', { motivoCancelacion: 'a'.repeat(501) }, 'motivoCancelacion'],
        ['sin procedimientos', { procedimientos: [] }, 'procedimientos'],
        ['procedimientos en null', { procedimientos: null }, 'procedimientos'],
        ['21 evidencias', { evidencias: buildEvidences(21) }, 'evidencias'],
        [
            'repuesto con cantidad cero',
            { repuestosUtilizados: [{ nombre: 'Filtro', cantidad: 0, valorUnitario: 1 }] },
            'repuestosUtilizados.0.cantidad',
        ],
        [
            'cobro con valor cero',
            { cobrosServicioTecnico: [{ nombre: 'Torno', valor: 0 }] },
            'cobrosServicioTecnico.0.valor',
        ],
    ])('rechaza %s', async (_caso, cambios, ruta) => {
        expect(await collectInvalidPaths(cambios)).toContain(ruta);
    });

    it.each([
        ['número de orden de cinco dígitos', { numeroOrden: 'OS-2026-10000' }],
        ['kilometraje en cero', { kilometraje: 0 }],
        ['abonoInicial y manoDeObra en 1', { abonoInicial: 1, manoDeObra: 1 }],
        ['saldo negativo', { saldo: -5000 }],
        ['motivo de 500 caracteres', { motivoCancelacion: 'a'.repeat(500) }],
        ['20 evidencias', { evidencias: buildEvidences(20) }],
        ['evidencias en null', { evidencias: null }],
    ])('acepta %s', async (_caso, cambios) => {
        expect(await collectInvalidPaths(cambios)).toEqual([]);
    });

    it.each([
        ['tipo de procedimiento', { procedimientos: [{ ...PROCEDIMIENTO, tipo: 'OTRA' }] }, 'procedimientos.0.tipo'],
        [
            'estado de procedimiento',
            { procedimientos: [{ ...PROCEDIMIENTO, estado: 'TERMINADO' }] },
            'procedimientos.0.estado',
        ],
        [
            'momento de evidencia',
            { evidencias: [{ ...buildEvidences(1)[0], momento: 'ENTREGA' }] },
            'evidencias.0.momento',
        ],
        [
            'tipo de archivo de evidencia',
            { evidencias: [{ ...buildEvidences(1)[0], tipoArchivo: 'AUDIO' }] },
            'evidencias.0.tipoArchivo',
        ],
    ])('rechaza un valor fuera del ENUM compartido en %s', async (_caso, cambios, ruta) => {
        expect(await collectInvalidPaths(cambios)).toContain(ruta);
    });

    it('acepta cada valor de los ENUM compartidos de procedimientos y evidencias', async () => {
        for (const tipo of TIPOS_PROCEDIMIENTO) {
            const procedimiento = { tipo, nombre: 'Cambio de aceite' };
            expect(await collectInvalidPaths({ procedimientos: [procedimiento] })).toEqual([]);
        }
        for (const estado of ESTADOS_PROCEDIMIENTO) {
            expect(await collectInvalidPaths({ procedimientos: [{ ...PROCEDIMIENTO, estado }] })).toEqual([]);
        }
        for (const momento of MOMENTOS_EVIDENCIA) {
            expect(await collectInvalidPaths({ evidencias: [{ ...buildEvidences(1)[0], momento }] })).toEqual([]);
        }
        for (const tipoArchivo of TIPOS_ARCHIVO) {
            expect(await collectInvalidPaths({ evidencias: [{ ...buildEvidences(1)[0], tipoArchivo }] })).toEqual([]);
        }
    });

    it.each(['cliente.identificacion', 'cliente.telefonoPrincipal', 'vehiculo.placa'])(
        'rechaza un formato inválido en %s',
        async (ruta) => {
            const orden = new OrdenServicio(buildOrderData());
            orden.set(ruta, 'x');

            await expect(orden.validate()).rejects.toThrow(ruta);
        },
    );
});

describe('validateOrderRules', () => {
    it.each([
        ['RECIBIDA', true],
        ['EN_PROCESO', true],
        ['LISTA_PARA_ENTREGA', true],
        ['FINALIZADA', false],
        ['CANCELADA', false],
    ])('calcula abierta para el estado %s', async (estado, abierta) => {
        const orden = new OrdenServicio(buildOrderData({
            estado,
            abierta: !abierta,
            motivoCancelacion: 'El cliente desistió',
            procedimientos: [{ ...PROCEDIMIENTO, estado: 'FINALIZADO' }],
        }));

        await orden.validate();

        expect(orden.abierta).toBe(abierta);
        expect((ESTADOS_ABIERTOS as readonly string[]).includes(estado)).toBe(abierta);
    });

    it.each([undefined, '   '])('exige el motivo al cancelar (motivo: %j)', async (motivoCancelacion) => {
        expect(await collectInvalidPaths({ estado: 'CANCELADA', motivoCancelacion })).toContain('motivoCancelacion');
    });

    it('rechaza un procedimiento «Otro» de menos de 3 caracteres, contados sin espacios', async () => {
        const rutas = await collectInvalidPaths({ procedimientos: [{ tipo: 'OTRO', nombre: '  ab  ' }] });

        expect(rutas).toContain('procedimientos.0.nombre');
    });

    it('acepta un procedimiento «Otro» de 3 caracteres', async () => {
        expect(await collectInvalidPaths({ procedimientos: [{ tipo: 'OTRO', nombre: 'abc' }] })).toEqual([]);
    });

    it('reporta como error de validación un procedimiento «Otro» sin nombre', async () => {
        const rutas = await collectInvalidPaths({ procedimientos: [{ tipo: 'OTRO' }] });

        expect(rutas).toContain('procedimientos.0.nombre');
    });

    it.each(['SIN_REALIZAR', 'EN_PROCESO'])('impide finalizar con un procedimiento en %s (RF06)', async (estado) => {
        const rutas = await collectInvalidPaths({
            estado: 'FINALIZADA',
            procedimientos: [{ ...PROCEDIMIENTO, estado: 'FINALIZADO' }, { ...PROCEDIMIENTO, estado }],
        });

        expect(rutas).toEqual(['estado']);
    });

    it('permite finalizar con todos los procedimientos finalizados y marca la orden como cerrada', async () => {
        const orden = await OrdenServicio.create(
            buildOrderData({ procedimientos: [{ ...PROCEDIMIENTO, estado: 'FINALIZADO' }] }),
        );

        orden.estado = 'FINALIZADA';
        await orden.save();

        expect(await OrdenServicio.findById(orden._id).lean()).toMatchObject({ estado: 'FINALIZADA', abierta: false });
    });

    it('no cambia abierta al guardar una orden cargada sin el estado', async () => {
        const { _id } = await OrdenServicio.create(buildOrderData());

        const parcial = await OrdenServicio.findById(_id).select('procedimientos version').orFail();
        parcial.procedimientos[0]!.estado = 'EN_PROCESO';
        await parcial.save();

        expect(await OrdenServicio.findById(_id).lean()).toMatchObject({ estado: 'RECIBIDA', abierta: true });
    });

    it('impide finalizar una orden cargada sin los procedimientos', async () => {
        const { _id } = await OrdenServicio.create(buildOrderData());

        const parcial = await OrdenServicio.findById(_id).select('estado abierta version').orFail();
        parcial.estado = 'FINALIZADA';

        await expect(parcial.save()).rejects.toThrow('sin cargar sus procedimientos');
        expect(await OrdenServicio.findById(_id).lean()).toMatchObject({ estado: 'RECIBIDA', abierta: true });
    });

    it('también corre en insertMany y en las inserciones de bulkWrite', async () => {
        const invalida = buildOrderData({ estado: 'FINALIZADA' });

        await expect(OrdenServicio.insertMany([invalida])).rejects.toThrow('procedimientos sin finalizar');
        await expect(
            OrdenServicio.bulkWrite([{ insertOne: { document: invalida } }], { throwOnValidationError: true }),
        ).rejects.toThrow();
        expect(await OrdenServicio.countDocuments()).toBe(0);
    });

    it('rechaza el segundo de dos cambios simultáneos sobre la misma orden', async () => {
        const { _id } = await OrdenServicio.create(buildOrderData());
        const primera = await OrdenServicio.findById(_id).orFail();
        const segunda = await OrdenServicio.findById(_id).orFail();

        primera.kilometraje = 13000;
        await primera.save();
        segunda.kilometraje = 14000;

        await expect(segunda.save()).rejects.toThrow(mongoose.Error.VersionError);
    });
});

describe('actualizaciones por consulta', () => {
    it.each([
        ['estado suelto', { estado: 'FINALIZADA' }],
        ['$set de abierta', { $set: { abierta: false } }],
        ['$set de un procedimiento', { $set: { 'procedimientos.0.estado': 'FINALIZADO' } }],
        ['$push de procedimientos', { $push: { procedimientos: PROCEDIMIENTO } }],
        ['$unset de estado', { $unset: { estado: 1 } }],
        ['$rename hacia un campo protegido', { $rename: { motivoCancelacion: 'estado' } }],
    ])('rechaza %s en updateOne, updateMany y findOneAndUpdate', async (_caso, cambio) => {
        const { _id } = await OrdenServicio.create(buildOrderData());

        await expect(OrdenServicio.updateOne({ _id }, cambio)).rejects.toThrow(SOLO_CON_SAVE);
        await expect(OrdenServicio.updateMany({}, cambio)).rejects.toThrow(SOLO_CON_SAVE);
        await expect(OrdenServicio.findByIdAndUpdate(_id, cambio)).rejects.toThrow(SOLO_CON_SAVE);
        expect(await OrdenServicio.findById(_id).lean()).toMatchObject({ estado: 'RECIBIDA', abierta: true });
    });

    it('rechaza updateOne llamado desde el documento', async () => {
        const orden = await OrdenServicio.create(buildOrderData());

        await expect(orden.updateOne({ estado: 'FINALIZADA' })).rejects.toThrow(SOLO_CON_SAVE);
    });

    it('rechaza upsert, pipelines y reemplazos', async () => {
        await expect(OrdenServicio.updateOne({}, { kilometraje: 1 }, { upsert: true })).rejects.toThrow('upsert');
        await expect(
            OrdenServicio.updateOne({}, [{ $set: { kilometraje: 1 } }], { updatePipeline: true }),
        ).rejects.toThrow('pipeline');
        await expect(OrdenServicio.replaceOne({}, buildOrderData())).rejects.toThrow('reemplazar');
        await expect(OrdenServicio.findOneAndReplace({}, buildOrderData())).rejects.toThrow('reemplazar');
    });

    it('permite propagar la placa (RF29) y reasignar el técnico (RF12, RF16)', async () => {
        const { _id } = await OrdenServicio.create(buildOrderData());

        await OrdenServicio.updateMany({ 'vehiculo.id': 10 }, { $set: { 'vehiculo.placa': 'XYZ98A' } });
        await OrdenServicio.updateOne({ _id }, { tecnicoAsignado: { id: 8, nombre: 'Luis' } });

        expect(await OrdenServicio.findById(_id).lean()).toMatchObject({
            vehiculo: { placa: 'XYZ98A' },
            tecnicoAsignado: { id: 8 },
        });
    });

    it.each([
        ['updateOne', { updateOne: { filter: {}, update: { estado: 'FINALIZADA' } } }, SOLO_CON_SAVE],
        ['updateMany', { updateMany: { filter: {}, update: { $set: { abierta: false } } } }, SOLO_CON_SAVE],
        ['upsert', { updateOne: { filter: {}, update: { kilometraje: 1 }, upsert: true } }, /upsert/],
        ['replaceOne', { replaceOne: { filter: {}, replacement: buildOrderData() } }, /reemplazar/],
    ])('rechaza %s dentro de bulkWrite', async (_caso, operacion, mensaje) => {
        await expect(OrdenServicio.bulkWrite([operacion as never])).rejects.toThrow(mensaje);
    });

    it('permite en bulkWrite los cambios de campos no protegidos', async () => {
        await OrdenServicio.create(buildOrderData());

        const resultado = await OrdenServicio.bulkWrite([
            { updateMany: { filter: {}, update: { $set: { 'vehiculo.placa': 'XYZ98A' } } } },
        ]);

        expect(resultado.modifiedCount).toBe(1);
    });
});

describe('índices de ordenes_servicio', () => {
    it('crea los índices del modelo de datos', async () => {
        const indices = await OrdenServicio.collection.indexes();

        expect(indices.map((indice) => JSON.stringify(indice.key)).sort()).toEqual([
            '{"_id":1}',
            '{"cliente.id":1,"fechaRecepcion":-1}',
            '{"estado":1,"fechaRecepcion":-1}',
            '{"fechaRecepcion":-1}',
            '{"numeroOrden":1}',
            '{"tecnicoAsignado.id":1,"estado":1}',
            '{"vehiculo.id":1,"fechaRecepcion":-1}',
            '{"vehiculo.id":1}',
            '{"vehiculo.marca.id":1,"fechaRecepcion":-1}',
        ]);
        expect(indices.find((indice) => indice.name === 'una_orden_abierta_por_vehiculo')).toMatchObject({
            unique: true,
            partialFilterExpression: { abierta: true },
        });
    });

    it('impide dos órdenes abiertas para el mismo vehículo, aunque estén en estados distintos', async () => {
        await OrdenServicio.create(buildOrderData());

        await expect(
            OrdenServicio.create(buildOrderData({ numeroOrden: 'OS-2026-0002', estado: 'EN_PROCESO' })),
        ).rejects.toMatchObject({ code: 11000, message: expect.stringContaining('una_orden_abierta_por_vehiculo') });
    });

    it('permite otra orden del vehículo cuando la anterior ya se cerró', async () => {
        const anterior = await OrdenServicio.create(buildOrderData());
        anterior.estado = 'CANCELADA';
        anterior.motivoCancelacion = 'El cliente desistió';
        await anterior.save();

        await OrdenServicio.create(buildOrderData({ numeroOrden: 'OS-2026-0002' }));

        expect(await OrdenServicio.countDocuments({ 'vehiculo.id': 10 })).toBe(2);
    });

    it('impide repetir el número de orden', async () => {
        await OrdenServicio.create(buildOrderData());
        const otroVehiculo = { ...buildOrderData().vehiculo, id: 11 };

        await expect(
            OrdenServicio.create(buildOrderData({ vehiculo: otroVehiculo })),
        ).rejects.toMatchObject({ code: 11000 });
    });
});
