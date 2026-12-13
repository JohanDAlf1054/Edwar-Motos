import type { CambioContrasena, PerfilPropio } from '@edwar-motos/shared';
import type { Request, Response } from 'express';
import { getValidatedInput } from '../../http/validate.js';
import { getAuthenticatedUser } from '../autenticacion/index.js';
import { findActiveTechnicians, findOwnProfile, replaceOwnPassword } from './usuario.service.js';

/**
 * Controlador de `GET /api/v1/me`: responde con el usuario autenticado, su rol y sus permisos vigentes.
 *
 * @param _req - Petición de Express; no se usa.
 * @param res - Respuesta de Express: 200 con un `PerfilPropio`.
 * @returns Una promesa que se resuelve cuando la respuesta queda enviada.
 * @throws {ApiError} `NO_AUTENTICADO` (401) si el usuario ya no existe.
 */
export async function getOwnProfile(_req: Request, res: Response): Promise<void> {
    const { usuarioId } = getAuthenticatedUser(res);
    const perfil: PerfilPropio = await findOwnProfile(usuarioId);
    res.setHeader('Cache-Control', 'no-store');
    res.json(perfil);
}

/**
 * Controlador de `POST /api/v1/me/contrasena`: reemplaza la contraseña del usuario autenticado.
 *
 * @param _req - Petición; el cuerpo validado está en `res.locals`.
 * @param res - Respuesta: 204.
 * @returns Una promesa que se resuelve al responder.
 */
export async function changeOwnPassword(_req: Request, res: Response): Promise<void> {
    const { usuarioId } = getAuthenticatedUser(res);
    const { body } = getValidatedInput<{ body: CambioContrasena }>(res);
    await replaceOwnPassword(usuarioId, body.contrasenaNueva);
    res.status(204).end();
}

/**
 * Controlador de `GET /api/v1/tecnicos`: los usuarios activos que pueden atender órdenes.
 *
 * @param _req - Petición; no se usa.
 * @param res - Respuesta: 200 con la lista.
 * @returns Una promesa que se resuelve al responder.
 */
export async function listTechnicians(_req: Request, res: Response): Promise<void> {
    res.json(await findActiveTechnicians());
}
