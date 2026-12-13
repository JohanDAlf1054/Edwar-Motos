// La paginación sobre MongoDB (RNF19, HT-19), con un modelo propio de la prueba: los de las órdenes y la
// bitácora no se usan fuera de sus módulos. El orden es el que usarán sus listados: fecha y `_id`, descendentes.
import { createPageSchema } from '@edwar-motos/shared';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dropTestDatabase, openTestDatabase } from '../../test-utils/mongo.js';
import { buildPage, getPageWindow } from '../paginacion.js';

const registroSchema = new mongoose.Schema({ grupo: { type: String }, fecha: { type: Date } });
registroSchema.index({ fecha: -1 });
const Registro = mongoose.model('PruebaPaginacion', registroSchema, 'prueba_paginacion');

const respuestaSchema = createPageSchema(z.object({ id: z.string(), dia: z.number() }));

/**
 * Lee una página del grupo pedido como lo hará un repositorio de MongoDB.
 *
 * @param grupo - Filtro del listado.
 * @param pagina - Página desde 1.
 * @returns La respuesta del listado.
 */
async function findPage(grupo: string, pagina: number) {
    const consulta = { pagina, tamano: 10 as const };
    const { skip, take } = getPageWindow(consulta);
    const [documentos, total] = await Promise.all([
        Registro.find({ grupo }).sort({ fecha: -1, _id: -1 }).skip(skip).limit(take).lean(),
        Registro.countDocuments({ grupo }),
    ]);
    return buildPage(
        documentos.map((documento) => ({ id: String(documento._id), dia: documento.fecha!.getUTCDate() })),
        total,
        consulta,
    );
}

beforeAll(async () => {
    await openTestDatabase();
    // 25 registros del grupo A repartidos en 3 fechas (muchos empates) y 5 de otro grupo
    await Registro.insertMany([
        ...Array.from({ length: 25 }, (_, indice) => ({ grupo: 'A', fecha: new Date(Date.UTC(2026, 0, (indice % 3) + 1)) })),
        ...Array.from({ length: 5 }, () => ({ grupo: 'B', fecha: new Date(Date.UTC(2026, 0, 9)) })),
    ]);
}, 30_000);

afterAll(async () => {
    await dropTestDatabase();
}, 30_000);

describe('listado paginado sobre MongoDB', () => {
    it('cuenta solo lo que cumple el filtro y cumple el contrato de la respuesta', async () => {
        const pagina = respuestaSchema.parse(await findPage('A', 1));

        expect(pagina.registros).toHaveLength(10);
        expect(pagina.total).toBe(25);
    });

    it('recorre todo del más reciente al más antiguo, sin repetir ni perder registros', async () => {
        const registros = (await Promise.all([1, 2, 3].map((numero) => findPage('A', numero)))).flatMap(
            (pagina) => pagina.registros,
        );

        expect(registros).toHaveLength(25);
        expect(new Set(registros.map((registro) => registro.id)).size).toBe(25);
        expect(registros).toEqual(
            [...registros].sort((a, b) => b.dia - a.dia || b.id.localeCompare(a.id)),
        );
    });

    it('una página fuera de rango llega vacía con el total real', async () => {
        expect(await findPage('A', 4)).toEqual({ registros: [], total: 25, pagina: 4, tamano: 10 });
    });
});
