import type { MarcaResumen, ProcedimientoCatalogo } from '@edwar-motos/shared';
import { Router } from 'express';
import { bigintToNumber } from '../../db/bigint.js';
import { prisma } from '../../db/prisma.js';
import { requirePermission } from '../roles/index.js';

/**
 * Lista las marcas activas, por nombre.
 *
 * @returns Id y nombre de cada marca.
 */
export async function listActiveBrands(): Promise<MarcaResumen[]> {
    const marcas = await prisma.marcaMotocicleta.findMany({ where: { estado: 'ACTIVO' }, orderBy: { nombre: 'asc' } });
    return marcas.map((marca) => ({ id: bigintToNumber(marca.id), nombre: marca.nombre }));
}

/**
 * Lista los procedimientos activos del catálogo, por nombre.
 *
 * @returns Id y nombre de cada procedimiento.
 */
export async function listActiveProcedures(): Promise<ProcedimientoCatalogo[]> {
    const procedimientos = await prisma.procedimiento.findMany({ where: { estado: 'ACTIVO' }, orderBy: { nombre: 'asc' } });
    return procedimientos.map((procedimiento) => ({ id: bigintToNumber(procedimiento.id), nombre: procedimiento.nombre }));
}

/**
 * Crea el router de solo lectura de los catálogos que usan los formularios: marcas y procedimientos activos.
 *
 * @returns El router con sus rutas.
 */
export function createCatalogosRouter(): Router {
    const router = Router();
    router.get('/marcas', requirePermission('VEHICULOS', 'VER'), async (_req, res) => {
        res.json(await listActiveBrands());
    });
    router.get('/procedimientos', requirePermission('ORDENES_SERVICIO', 'VER'), async (_req, res) => {
        res.json(await listActiveProcedures());
    });
    return router;
}
