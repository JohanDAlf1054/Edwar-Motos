import { cambioContrasenaSchema } from '@edwar-motos/shared';
import { Router, type Request, type Response } from 'express';
import { prisma } from '../../db/prisma.js';
import { validateRequest } from '../../http/validate.js';
import { allowWithoutPermission, requirePermission } from '../roles/index.js';
import { changeOwnPassword, getOwnProfile, listTechnicians } from './usuario.controller.js';

/**
 * Crea el router del módulo de usuarios: el propio perfil (`GET /me`), el cambio de la propia contraseña
 * (`POST /me/contrasena`), el tiempo de inactividad de la sesión (`GET /me/sesion`) y la lista de técnicos que pueden atender órdenes (`GET /tecnicos`).
 *
 * @returns El router, con sus rutas registradas.
 */
export function createUsuariosRouter(): Router {
    const router = Router();

    router.get('/me', allowWithoutPermission('CUENTA_PROPIA'), getOwnProfile);
    router.post(
        '/me/contrasena',
        allowWithoutPermission('CUENTA_PROPIA'),
        validateRequest({ body: cambioContrasenaSchema }),
        changeOwnPassword,
    );
    router.get('/me/sesion', allowWithoutPermission('CUENTA_PROPIA'), getSessionSettings);
    router.get('/tecnicos', requirePermission('ORDENES_SERVICIO', 'VER'), listTechnicians);

    return router;
}

/**
 * Responde el tiempo de inactividad configurado, con el que la web cierra la sesión (RF19).
 *
 * @param _req - Petición.
 * @param res - Respuesta: `{ tiempoInactividadMinutos }`.
 * @returns Una promesa que se resuelve al responder.
 */
async function getSessionSettings(_req: Request, res: Response): Promise<void> {
    const configuracion = await prisma.configuracionSistema.findFirst();
    res.json({ tiempoInactividadMinutos: configuracion?.tiempoInactividadMinutos ?? 60 });
}