import { COOKIE_TOKEN_RENOVACION, inicioSesionSchema, type InicioSesion, type RespuestaInicioSesion } from '@edwar-motos/shared';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { getValidatedInput, validateRequest } from '../../http/validate.js';
import { ApiError } from '../../errors/api-error.js';
import { endSession, renewSession, startSession, type SesionEmitida } from './auth.service.js';
import { readRequestCookie } from './cookies-peticion.js';
import { clearAuthCookies, setAuthCookies } from './cookies-sesion.js';

/**
 * Escribe las cookies de una sesión emitida y responde si hay que cambiar la contraseña.
 *
 * @param res - Respuesta de Express.
 * @param sesion - Tokens de la sesión.
 */
function sendSession(res: Response, sesion: SesionEmitida): void {
    setAuthCookies(res, sesion);
    res.setHeader('Cache-Control', 'no-store');
    const cuerpo: RespuestaInicioSesion = { requiereCambioContrasena: sesion.requiereCambioContrasena };
    res.json(cuerpo);
}

/**
 * Controlador de `POST /auth/login`.
 *
 * @param _req - Petición; el cuerpo ya validado está en `res.locals`.
 * @param res - Respuesta: 200 con las cookies de la sesión.
 * @returns Una promesa que se resuelve al responder.
 */
async function login(_req: Request, res: Response): Promise<void> {
    const { body } = getValidatedInput<{ body: InicioSesion }>(res);
    sendSession(res, await startSession(body));
}

/**
 * Controlador de `POST /auth/refresh`: rota el token de renovación.
 *
 * @param req - Petición con la cookie del token de renovación.
 * @param res - Respuesta: 200 con las cookies nuevas, o 401 y las cookies borradas.
 * @returns Una promesa que se resuelve al responder.
 * @throws {ApiError} `NO_AUTENTICADO` si no hay token o la sesión ya no vale.
 */
async function refresh(req: Request, res: Response): Promise<void> {
    const token = readRequestCookie(req, COOKIE_TOKEN_RENOVACION);
    if (!token) {
        clearAuthCookies(res);
        throw new ApiError('NO_AUTENTICADO', 'Tu sesión terminó. Inicia sesión de nuevo.');
    }
    try {
        sendSession(res, await renewSession(token));
    } catch (error) {
        clearAuthCookies(res);
        throw error;
    }
}

/**
 * Controlador de `POST /auth/logout`: cierra la sesión y borra las cookies.
 *
 * @param req - Petición con la cookie del token de renovación.
 * @param res - Respuesta: 204.
 * @returns Una promesa que se resuelve al responder.
 */
async function logout(req: Request, res: Response): Promise<void> {
    const { body } = getValidatedInput<{ body: { motivo?: 'CIERRE_MANUAL' | 'INACTIVIDAD' } }>(res);
    await endSession(readRequestCookie(req, COOKIE_TOKEN_RENOVACION), body.motivo ?? 'CIERRE_MANUAL');
    clearAuthCookies(res);
    res.status(204).end();
}

/**
 * Crea el router público de autenticación: inicio de sesión, renovación y cierre.
 *
 * @returns El router con sus rutas.
 */
export function createAuthRouter(): Router {
    const router = Router();
    router.post('/auth/login', validateRequest({ body: inicioSesionSchema }), login);
    router.post('/auth/refresh', refresh);
    router.post(
        '/auth/logout',
        validateRequest({ body: z.strictObject({ motivo: z.enum(['CIERRE_MANUAL', 'INACTIVIDAD']).optional() }) }),
        logout,
    );
    return router;
}
