import type { PerfilPropio } from '@edwar-motos/shared';
import type { Request, Response } from 'express';
import { getAuthenticatedUser } from '../autenticacion/index.js';
import { findOwnProfile } from './usuario.service.js';

/**
 * Controlador de `GET /api/v1/me`: responde con el usuario autenticado, su rol y sus permisos vigentes. No
 * exige permiso (es una acción sobre la propia cuenta) pero sí autenticación, y no recibe datos de entrada.
 * La respuesta lleva `Cache-Control: no-store`: son datos personales y permisos vigentes que ningún proxy ni
 * navegador debe guardar.
 *
 * @param _req - Petición de Express; no se usa.
 * @param res - Respuesta de Express: 200 con un `PerfilPropio`.
 * @returns Una promesa que se resuelve cuando la respuesta queda enviada.
 * @throws {ApiError} `NO_AUTENTICADO` (401) si el usuario ya no existe. Si PostgreSQL falla, responde 500.
 */
export async function getOwnProfile(_req: Request, res: Response): Promise<void> {
    const { usuarioId } = getAuthenticatedUser(res);
    const perfil: PerfilPropio = await findOwnProfile(usuarioId);
    res.setHeader('Cache-Control', 'no-store');
    res.json(perfil);
}
