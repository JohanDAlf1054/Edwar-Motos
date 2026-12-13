import { COOKIE_TOKEN_ACCESO, MENSAJE_NO_AUTENTICADO } from '@edwar-motos/shared';
import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { readRequestCookie } from './cookies-peticion.js';
import { findActiveSessionForToken } from './sesion.service.js';
import { InvalidAccessTokenError, isValidId, verifyAccessToken, type IdentidadToken } from './token-acceso.js';

/**
 * Crea el error 401 de una petición no autenticada. Es siempre el mismo, sea cual sea la causa, para que la
 * respuesta no ayude a distinguir un token ausente, alterado, vencido o de una sesión cerrada.
 *
 * @returns Un `ApiError` con el código `NO_AUTENTICADO` y el mensaje fijo.
 */
function createUnauthenticatedError(): ApiError {
    return new ApiError('NO_AUTENTICADO', MENSAJE_NO_AUTENTICADO);
}

/**
 * Lee el token de acceso de la cookie de la petición. Si la cookie viene repetida cuenta la primera. No
 * acepta el token en ningún otro lugar (por ejemplo, un encabezado `Authorization`): los tokens viajan solo
 * en cookies httpOnly (RT-05, HT-11).
 *
 * @param req - Petición de Express.
 * @returns El valor de la cookie, o `undefined` si falta o está vacía.
 */
function readAccessTokenCookie(req: Request): string | undefined {
    return readRequestCookie(req, COOKIE_TOKEN_ACCESO);
}

/**
 * Middleware que exige un token de acceso válido y una sesión activa. Verifica la firma y el vencimiento del
 * token de la cookie, comprueba la sesión en PostgreSQL y deja el usuario y la sesión en `res.locals`
 * (`usuarioId`, que lee el registro técnico, y `sesionId`). No mira el rol ni los permisos (HT-18) ni rechaza
 * a un usuario solo porque esté inactivo: ese corte ocurre al rechazar la renovación.
 *
 * @param req - Petición de Express.
 * @param res - Respuesta de Express, donde se dejan el usuario y la sesión.
 * @param next - Continúa con el siguiente middleware si la petición está autenticada.
 * @returns Una promesa que se resuelve al llamar a `next`.
 * @throws {ApiError} `NO_AUTENTICADO` (401) si no hay token, es inválido o venció, o su sesión no existe, está
 *   cerrada, venció o es de otro usuario. Express 5 lo envía al manejador de errores.
 * @throws Si PostgreSQL falla al comprobar la sesión: responde 500 y nunca acepta la petición.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
    const token = readAccessTokenCookie(req);
    if (token === undefined) {
        throw createUnauthenticatedError();
    }

    let identidad: IdentidadToken;
    try {
        identidad = await verifyAccessToken(token);
    } catch (error) {
        throw error instanceof InvalidAccessTokenError ? createUnauthenticatedError() : error;
    }

    const sesion = await findActiveSessionForToken(identidad);
    if (!sesion) {
        throw createUnauthenticatedError();
    }

    res.locals.usuarioId = identidad.usuarioId;
    res.locals.sesionId = identidad.sesionId;
    next();
}

/**
 * Lee el usuario y la sesión que `requireAuth` dejó en la respuesta, validando su forma, para que ningún
 * controlador lea `res.locals` sin tipo.
 *
 * @param res - Respuesta de Express de una ruta protegida.
 * @returns El id del usuario y el de la sesión, como números.
 * @throws {Error} Si la ruta no pasó por `requireAuth` (error de programación: responde 500).
 */
export function getAuthenticatedUser(res: Response): IdentidadToken {
    const usuarioId: unknown = res.locals.usuarioId;
    const sesionId: unknown = res.locals.sesionId;

    if (!isValidId(usuarioId) || !isValidId(sesionId)) {
        throw new Error('La ruta no pasó por requireAuth: no hay un usuario autenticado en la respuesta');
    }
    return { usuarioId, sesionId };
}
