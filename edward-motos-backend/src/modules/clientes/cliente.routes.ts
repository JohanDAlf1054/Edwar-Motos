import { clienteEntradaSchema, createListQuerySchema, filtroEstadoClienteSchema, idSchema, type ClienteEntrada, type EstadoRegistro, type TamanoPagina } from '@edwar-motos/shared';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { getValidatedInput, validateRequest } from '../../http/validate.js';
import { requirePermission } from '../roles/index.js';
import { createClient, getClient, listClients, setClientStatus, updateClient } from './cliente.service.js';

const parametrosId = z.strictObject({ id: idSchema });

/**
 * Crea el router de clientes: listado, detalle, registro, edición, inactivación y reactivación.
 *
 * @returns El router con sus rutas.
 */
export function createClientesRouter(): Router {
    const router = Router();

    router.get(
        '/clientes',
        requirePermission('CLIENTES', 'VER'),
        validateRequest({ query: createListQuerySchema({ estado: filtroEstadoClienteSchema }) }),
        async (_req: Request, res: Response) => {
            const { query } = getValidatedInput<{ query: { pagina: number; tamano: TamanoPagina; busqueda?: string; estado?: EstadoRegistro } }>(res);
            res.json(await listClients(query));
        },
    );
    router.get('/clientes/:id', requirePermission('CLIENTES', 'VER'), validateRequest({ params: parametrosId }), async (_req, res) => {
        const { params } = getValidatedInput<{ params: { id: number } }>(res);
        res.json(await getClient(params.id));
    });
    router.post('/clientes', requirePermission('CLIENTES', 'CREAR'), validateRequest({ body: clienteEntradaSchema }), async (_req, res) => {
        const { body } = getValidatedInput<{ body: ClienteEntrada }>(res);
        res.status(201).json(await createClient(body));
    });
    router.put(
        '/clientes/:id',
        requirePermission('CLIENTES', 'EDITAR'),
        validateRequest({ params: parametrosId, body: clienteEntradaSchema }),
        async (_req, res) => {
            const { params, body } = getValidatedInput<{ params: { id: number }; body: ClienteEntrada }>(res);
            res.json(await updateClient(params.id, body));
        },
    );
    router.post('/clientes/:id/inactivar', requirePermission('CLIENTES', 'INACTIVAR'), validateRequest({ params: parametrosId }), async (_req, res) => {
        const { params } = getValidatedInput<{ params: { id: number } }>(res);
        res.json(await setClientStatus(params.id, 'INACTIVO'));
    });
    router.post('/clientes/:id/reactivar', requirePermission('CLIENTES', 'INACTIVAR'), validateRequest({ params: parametrosId }), async (_req, res) => {
        const { params } = getValidatedInput<{ params: { id: number } }>(res);
        res.json(await setClientStatus(params.id, 'ACTIVO'));
    });

    return router;
}
