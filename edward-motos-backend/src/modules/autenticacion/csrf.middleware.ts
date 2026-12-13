import { timingSafeEqual } from 'node:crypto';
import { COOKIE_TOKEN_ACCESO, COOKIE_TOKEN_CSRF, ENCABEZADO_CSRF, MENSAJE_CSRF_INVALIDO } from '@edwar-motos/shared';
import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { hasAuthCookie, readRequestCookie } from './cookies-peticion.js';
import { InvalidAccessTokenError, verifyAccessToken } from './token-acceso.js';
import { verifyCsrfToken } from './token-csrf.js';

/** Una ruta que no exige el token anti-CSRF: el método y la ruta completa, por ejemplo `/api/v1/auth/login`. */
export interface RutaSinCsrf {
    metodo: string;
    ruta: string;
}

/**
 * Rutas de `/api/v1` que modifican datos y no exigen el token anti-CSRF: las que se usan sin sesión (el inicio
 * de sesión y la recuperación de contraseña), donde todavía no hay cookie anti-CSRF y un usuario con cookies
 * viejas o corruptas debe poder entrar. Es una lista cerrada y vacía hoy: cada historia que agrega una ruta así
 * la declara aquí a propósito, y `routes.test.ts` fija su contenido para que no crezca sin que se note.
 */
export const RUTAS_SIN_CSRF: readonly RutaSinCsrf[] = Object.freeze([{ metodo: 'POST', ruta: '/api/v1/auth/login' }]);

/** Métodos que no modifican datos y por eso no exigen el token anti-CSRF. Cualquier otro método sí lo exige. */
const METODOS_SEGUROS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Crea el error 403 de una petición sin un token anti-CSRF válido. Es siempre el mismo, sea cual sea la
 * comprobación que falló, para que la respuesta no ayude a distinguir la causa.
 *
 * @returns Un `ApiError` con el código `CSRF_INVALIDO` y el mensaje fijo.
 */
function createCsrfError(): ApiError {
    return new ApiError('CSRF_INVALIDO', MENSAJE_CSRF_INVALIDO);
}

/**
 * Normaliza una ruta para compararla como lo hace el enrutador de Express: sin distinguir mayúsculas y sin la
 * barra final (salvo la raíz).
 *
 * @param ruta - Ruta de la petición, sin query string.
 * @returns La ruta en minúsculas y sin barra final.
 */
function normalizePath(ruta: string): string {
    const minusculas = ruta.toLowerCase();
    return minusculas.length > 1 && minusculas.endsWith('/') ? minusculas.slice(0, -1) : minusculas;
}

/**
 * Indica si la petición es de una ruta de la lista de exentas. La coincidencia es exacta en método y en ruta
 * completa: una ruta parecida (otro método, otro prefijo o un tramo más) no queda exenta.
 *
 * @param req - Petición de Express, ya dentro del router de `/api/v1`.
 * @param exentas - Lista cerrada de rutas exentas.
 * @returns `true` si el método y la ruta están en la lista.
 */
function isExemptRoute(req: Request, exentas: readonly RutaSinCsrf[]): boolean {
    const metodo = req.method.toUpperCase();
    const ruta = normalizePath(`${req.baseUrl}${req.path}`);
    return exentas.some((exenta) => exenta.metodo.toUpperCase() === metodo && normalizePath(exenta.ruta) === ruta);
}

/**
 * Compara dos textos en tiempo constante.
 *
 * @param a - Primer texto.
 * @param b - Segundo texto.
 * @returns `true` si son idénticos.
 */
function areTextsEqual(a: string, b: string): boolean {
    const bufferA = Buffer.from(a);
    const bufferB = Buffer.from(b);
    return bufferA.length === bufferB.length && timingSafeEqual(bufferA, bufferB);
}

/**
 * Comprueba el token anti-CSRF de una petición, en este orden: que el encabezado exista y sea un solo valor,
 * que la cookie exista y sea igual al encabezado, que la firma sea válida y, si la petición trae un token de
 * acceso que se pueda verificar, que su sesión sea la del token anti-CSRF. Un token de acceso alterado o
 * vencido no se compara: lo rechaza `requireAuth` con 401.
 *
 * @param req - Petición de Express.
 * @throws {ApiError} `CSRF_INVALIDO` (403) si alguna comprobación falla.
 */
async function assertValidCsrf(req: Request): Promise<void> {
    const encabezado = req.headers[ENCABEZADO_CSRF];
    const cookie = readRequestCookie(req, COOKIE_TOKEN_CSRF);
    if (typeof encabezado !== 'string' || encabezado === '' || cookie === undefined || !areTextsEqual(encabezado, cookie)) {
        throw createCsrfError();
    }

    const sesionId = verifyCsrfToken(encabezado);
    if (sesionId === null) {
        throw createCsrfError();
    }

    const tokenAcceso = readRequestCookie(req, COOKIE_TOKEN_ACCESO);
    if (tokenAcceso === undefined) {
        return;
    }
    try {
        const identidad = await verifyAccessToken(tokenAcceso);
        if (identidad.sesionId !== sesionId) {
            throw createCsrfError();
        }
    } catch (error) {
        if (!(error instanceof InvalidAccessTokenError)) {
            throw error;
        }
    }
}

/**
 * Crea el middleware anti-CSRF con una lista de rutas exentas. Existe para que las pruebas puedan declarar
 * rutas exentas; la API usa `requireCsrf`, que lo crea con `RUTAS_SIN_CSRF`.
 *
 * @param exentas - Rutas que no exigen el token anti-CSRF.
 * @returns El middleware: deja pasar los métodos de lectura, las peticiones sin cookies de autenticación y las
 *   rutas exentas, y a las demás les exige el token anti-CSRF (ver `assertValidCsrf`).
 */
export function createRequireCsrf(exentas: readonly RutaSinCsrf[]) {
    /**
     * Exige un token anti-CSRF válido a las peticiones que modifican datos y traen cookies de autenticación
     * (HT-11, RNF11). Se decide antes de `requireAuth` y de la validación de la petición: es barato (no usa la
     * base de datos) y es lo que permite proteger también las rutas públicas que usan cookies, como la renovación.
     *
     * @param req - Petición de Express.
     * @param _res - Respuesta de Express; no se usa.
     * @param next - Continúa con el siguiente middleware si la petición no necesita el token o lo trae válido.
     * @returns Una promesa que se resuelve al llamar a `next`.
     * @throws {ApiError} `CSRF_INVALIDO` (403) si la petición lo necesita y no lo trae válido. Express 5 lo
     *   envía al manejador de errores.
     */
    return async function requireCsrf(req: Request, _res: Response, next: NextFunction): Promise<void> {
        if (METODOS_SEGUROS.has(req.method.toUpperCase()) || !hasAuthCookie(req) || isExemptRoute(req, exentas)) {
            next();
            return;
        }
        await assertValidCsrf(req);
        next();
    };
}

/** Middleware anti-CSRF de la API: el primer paso del router de `/api/v1`, con la lista cerrada `RUTAS_SIN_CSRF`. */
export const requireCsrf = createRequireCsrf(RUTAS_SIN_CSRF);
