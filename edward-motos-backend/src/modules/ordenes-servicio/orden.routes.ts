import {
    cambioEstadoOrdenSchema,
    cambioEstadoProcedimientoSchema,
    cancelacionOrdenSchema,
    cobroEntradaSchema,
    createListQuerySchema,
    filtroEstadosOrdenSchema,
    idSchema,
    manoDeObraSchema,
    ordenEdicionSchema,
    ordenEntradaSchema,
    repuestoEntradaSchema,
    type EstadoOrden,
    type EstadoProcedimiento,
    type OrdenEdicion,
    type OrdenEntrada,
} from '@edwar-motos/shared';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { getValidatedInput, validateRequest } from '../../http/validate.js';
import { getAuthenticatedUser } from '../autenticacion/index.js';
import { requirePermission } from '../roles/index.js';
import {
    cancelOrder,
    changeOrderStatus,
    changeOrderValues,
    changeProcedureStatus,
    createOrder,
    getOrder,
    listOrders,
    setLaborCost,
    updateOrder,
    type ConsultaOrdenes,
} from './orden.service.js';

const numeroOrdenSchema = z.string().regex(/^OS-\d{4}-\d{4,}$/, 'Número de orden no válido.');
const objectIdSchema = z.string().regex(/^[0-9a-f]{24}$/i, 'Identificador no válido.');
const parametrosOrden = z.strictObject({ numero: numeroOrdenSchema });
const parametrosItem = z.strictObject({ numero: numeroOrdenSchema, itemId: objectIdSchema });
const fechaSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida.').optional();

/**
 * Lee el número de orden validado.
 *
 * @param res - Respuesta con la entrada validada.
 * @returns El número de la orden.
 */
function readOrderNumber(res: Response): string {
    return getValidatedInput<{ params: { numero: string } }>(res).params.numero;
}

/**
 * Crea el router de órdenes de servicio: listado, registro, detalle, edición, estados, procedimientos,
 * repuestos, mano de obra y cobros.
 *
 * @returns El router con sus rutas.
 */
export function createOrdenesRouter(): Router {
    const router = Router();

    router.get(
        '/ordenes',
        requirePermission('ORDENES_SERVICIO', 'VER'),
        validateRequest({
            query: createListQuerySchema({
                estados: filtroEstadosOrdenSchema,
                clienteId: idSchema.optional(),
                vehiculoId: idSchema.optional(),
                marcaId: idSchema.optional(),
                tecnicoId: idSchema.optional(),
                mias: z.enum(['true', 'false']).optional(),
                desde: fechaSchema,
                hasta: fechaSchema,
            }),
        }),
        async (_req, res) => {
            const { query } = getValidatedInput<{ query: ConsultaOrdenes & { mias?: 'true' | 'false' } }>(res);
            const { mias, ...consulta } = query;
            if (mias === 'true') {
                consulta.tecnicoId = getAuthenticatedUser(res).usuarioId;
            }
            res.json(await listOrders(consulta));
        },
    );
    router.post('/ordenes', requirePermission('ORDENES_SERVICIO', 'CREAR'), validateRequest({ body: ordenEntradaSchema }), async (_req, res) => {
        const { body } = getValidatedInput<{ body: OrdenEntrada }>(res);
        res.status(201).json(await createOrder(body, getAuthenticatedUser(res).usuarioId));
    });
    router.get('/ordenes/:numero', requirePermission('ORDENES_SERVICIO', 'VER'), validateRequest({ params: parametrosOrden }), async (_req, res) => {
        res.json(await getOrder(readOrderNumber(res)));
    });
    router.put(
        '/ordenes/:numero',
        requirePermission('ORDENES_SERVICIO', 'EDITAR'),
        validateRequest({ params: parametrosOrden, body: ordenEdicionSchema }),
        async (_req, res) => {
            const { body } = getValidatedInput<{ body: OrdenEdicion }>(res);
            res.json(await updateOrder(readOrderNumber(res), body));
        },
    );
    router.post(
        '/ordenes/:numero/estado',
        requirePermission('ORDENES_SERVICIO', 'CAMBIAR_ESTADO'),
        validateRequest({ params: parametrosOrden, body: cambioEstadoOrdenSchema }),
        async (_req, res) => {
            const { body } = getValidatedInput<{ body: { estado: EstadoOrden } }>(res);
            res.json(await changeOrderStatus(readOrderNumber(res), body.estado, getAuthenticatedUser(res).usuarioId));
        },
    );
    router.post(
        '/ordenes/:numero/cancelar',
        requirePermission('ORDENES_SERVICIO', 'CANCELAR'),
        validateRequest({ params: parametrosOrden, body: cancelacionOrdenSchema }),
        async (_req, res) => {
            const { body } = getValidatedInput<{ body: { motivo: string } }>(res);
            res.json(await cancelOrder(readOrderNumber(res), body.motivo, getAuthenticatedUser(res).usuarioId));
        },
    );
    router.post(
        '/ordenes/:numero/procedimientos/:itemId/estado',
        requirePermission('ORDENES_SERVICIO', 'CAMBIAR_ESTADO'),
        validateRequest({ params: parametrosItem, body: cambioEstadoProcedimientoSchema }),
        async (_req, res) => {
            const { params, body } = getValidatedInput<{ params: { numero: string; itemId: string }; body: { estado: EstadoProcedimiento } }>(res);
            res.json(await changeProcedureStatus(params.numero, params.itemId, body.estado, getAuthenticatedUser(res).usuarioId));
        },
    );

    router.post(
        '/ordenes/:numero/repuestos',
        requirePermission('ORDENES_SERVICIO', 'GESTIONAR_REPUESTOS'),
        validateRequest({ params: parametrosOrden, body: repuestoEntradaSchema }),
        async (_req, res) => {
            const { body } = getValidatedInput<{ body: Record<string, unknown> }>(res);
            res.json(await changeOrderValues(readOrderNumber(res), 'repuestosUtilizados', undefined, body));
        },
    );
    router.put(
        '/ordenes/:numero/repuestos/:itemId',
        requirePermission('ORDENES_SERVICIO', 'GESTIONAR_REPUESTOS'),
        validateRequest({ params: parametrosItem, body: repuestoEntradaSchema }),
        async (_req, res) => {
            const { params, body } = getValidatedInput<{ params: { numero: string; itemId: string }; body: Record<string, unknown> }>(res);
            res.json(await changeOrderValues(params.numero, 'repuestosUtilizados', params.itemId, body));
        },
    );
    router.delete(
        '/ordenes/:numero/repuestos/:itemId',
        requirePermission('ORDENES_SERVICIO', 'GESTIONAR_REPUESTOS'),
        validateRequest({ params: parametrosItem }),
        async (_req, res) => {
            const { params } = getValidatedInput<{ params: { numero: string; itemId: string } }>(res);
            res.json(await changeOrderValues(params.numero, 'repuestosUtilizados', params.itemId, null));
        },
    );
    router.put(
        '/ordenes/:numero/mano-de-obra',
        requirePermission('ORDENES_SERVICIO', 'EDITAR'),
        validateRequest({ params: parametrosOrden, body: manoDeObraSchema }),
        async (_req, res) => {
            const { body } = getValidatedInput<{ body: { valor: number | null } }>(res);
            res.json(await setLaborCost(readOrderNumber(res), body.valor));
        },
    );
    router.post(
        '/ordenes/:numero/cobros',
        requirePermission('ORDENES_SERVICIO', 'EDITAR'),
        validateRequest({ params: parametrosOrden, body: cobroEntradaSchema }),
        async (_req, res) => {
            const { body } = getValidatedInput<{ body: Record<string, unknown> }>(res);
            res.json(await changeOrderValues(readOrderNumber(res), 'cobrosServicioTecnico', undefined, body));
        },
    );
    router.put(
        '/ordenes/:numero/cobros/:itemId',
        requirePermission('ORDENES_SERVICIO', 'EDITAR'),
        validateRequest({ params: parametrosItem, body: cobroEntradaSchema }),
        async (_req, res) => {
            const { params, body } = getValidatedInput<{ params: { numero: string; itemId: string }; body: Record<string, unknown> }>(res);
            res.json(await changeOrderValues(params.numero, 'cobrosServicioTecnico', params.itemId, body));
        },
    );
    router.delete(
        '/ordenes/:numero/cobros/:itemId',
        requirePermission('ORDENES_SERVICIO', 'EDITAR'),
        validateRequest({ params: parametrosItem }),
        async (_req, res) => {
            const { params } = getValidatedInput<{ params: { numero: string; itemId: string } }>(res);
            res.json(await changeOrderValues(params.numero, 'cobrosServicioTecnico', params.itemId, null));
        },
    );

    return router;
}
