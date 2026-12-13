import { createListQuerySchema, idSchema, transferenciaVehiculoSchema, vehiculoEntradaSchema, type TamanoPagina, type VehiculoEntrada } from '@edwar-motos/shared';
import { Router } from 'express';
import { z } from 'zod';
import { getValidatedInput, validateRequest } from '../../http/validate.js';
import { requirePermission } from '../roles/index.js';
import { createVehicle, getVehicle, listVehicles, transferVehicle, updateVehicle } from './vehiculo.service.js';

const parametrosId = z.strictObject({ id: idSchema });

/**
 * Crea el router de vehículos: listado, detalle, registro, edición y transferencia.
 *
 * @returns El router con sus rutas.
 */
export function createVehiculosRouter(): Router {
    const router = Router();

    router.get(
        '/vehiculos',
        requirePermission('VEHICULOS', 'VER'),
        validateRequest({ query: createListQuerySchema({ marcaId: idSchema.optional(), clienteId: idSchema.optional() }) }),
        async (_req, res) => {
            const { query } = getValidatedInput<{ query: { pagina: number; tamano: TamanoPagina; busqueda?: string; marcaId?: number; clienteId?: number } }>(res);
            res.json(await listVehicles(query));
        },
    );
    router.get('/vehiculos/:id', requirePermission('VEHICULOS', 'VER'), validateRequest({ params: parametrosId }), async (_req, res) => {
        const { params } = getValidatedInput<{ params: { id: number } }>(res);
        res.json(await getVehicle(params.id));
    });
    router.post('/vehiculos', requirePermission('VEHICULOS', 'CREAR'), validateRequest({ body: vehiculoEntradaSchema }), async (_req, res) => {
        const { body } = getValidatedInput<{ body: VehiculoEntrada }>(res);
        res.status(201).json(await createVehicle(body));
    });
    router.put(
        '/vehiculos/:id',
        requirePermission('VEHICULOS', 'EDITAR'),
        validateRequest({ params: parametrosId, body: vehiculoEntradaSchema }),
        async (_req, res) => {
            const { params, body } = getValidatedInput<{ params: { id: number }; body: VehiculoEntrada }>(res);
            res.json(await updateVehicle(params.id, body));
        },
    );
    router.post(
        '/vehiculos/:id/transferir',
        requirePermission('VEHICULOS', 'TRANSFERIR'),
        validateRequest({ params: parametrosId, body: transferenciaVehiculoSchema }),
        async (_req, res) => {
            const { params, body } = getValidatedInput<{ params: { id: number }; body: { clienteId: number } }>(res);
            res.json(await transferVehicle(params.id, body.clienteId));
        },
    );

    return router;
}
