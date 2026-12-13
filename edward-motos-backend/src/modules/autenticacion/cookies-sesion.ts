import {
    COOKIE_TOKEN_ACCESO,
    COOKIE_TOKEN_CSRF,
    COOKIE_TOKEN_RENOVACION,
} from '@edwar-motos/shared';
import type { CookieOptions, Response } from 'express';
import { DURACION_TOKEN_ACCESO_SEGUNDOS } from './token-acceso.js';
import { createCsrfToken } from './token-csrf.js';

/** Duración máxima de una sesión: 12 horas desde el inicio de sesión (RNF06). Ninguna cookie la supera. */
const DURACION_SESION_SEGUNDOS = 12 * 60 * 60;

/** Vigencia mínima de una cookie: 1 segundo. Cero o negativa el navegador la borra o la trata como de sesión. */
const VIGENCIA_MINIMA_SEGUNDOS = 1;

/** Largo máximo del valor de un token en una cookie: bien por debajo de los 4096 bytes que admite un navegador. */
const LARGO_MAXIMO_TOKEN = 2048;

/** Caracteres que puede llevar el valor de un token en una cookie sin que Express lo codifique: base64url y punto (JWT). */
const VALOR_DE_TOKEN_VALIDO = /^[A-Za-z0-9._~-]+$/;

/** Ruta de la cookie del token de acceso: todas las rutas de la API. */
export const RUTA_COOKIE_TOKEN_ACCESO = '/api';

/** Ruta de la cookie del token de renovación: solo las rutas de autenticación, que son las que la usan. */
export const RUTA_COOKIE_TOKEN_RENOVACION = '/api/v1/auth';

/** Ruta de la cookie anti-CSRF: la raíz, porque `document.cookie` solo ve las cookies cuya ruta es prefijo de la del documento. */
export const RUTA_COOKIE_TOKEN_CSRF = '/';

/** Datos con los que se entregan las cookies de una sesión. */
export interface OpcionesCookiesSesion {
    /** Token de acceso (JWT) ya firmado. */
    tokenAcceso: string;
    /** Token de renovación (valor opaco) ya generado. */
    tokenRenovacion: string;
    /** Id de la sesión: el token anti-CSRF queda atado a ella. */
    sesionId: number;
    /** Momento en que vence la sesión (12 horas desde su inicio): de él salen las vigencias de dos de las cookies. */
    venceEn: Date;
}

/**
 * Atributos de seguridad comunes a las tres cookies: solo viajan por HTTPS (`Secure`, sin importar el entorno:
 * los navegadores aceptan `Secure` en `localhost`), solo en peticiones del mismo sitio (`SameSite=Strict`) y sin
 * `Domain`, de modo que quedan atadas al host exacto y no las reciben los subdominios.
 *
 * @param ruta - Ruta de la cookie.
 * @returns Las opciones de `res.cookie` o `res.clearCookie`, sin vigencia ni `HttpOnly`.
 */
function buildBaseOptions(ruta: string): CookieOptions {
    return { path: ruta, secure: true, sameSite: 'strict' };
}

/**
 * Comprueba que el valor de un token pueda ir en una cookie tal cual.
 *
 * @param nombre - Nombre del dato, para el mensaje del error.
 * @param valor - Valor a comprobar.
 * @throws {TypeError} Si no es un texto de hasta 2048 caracteres de los de base64url, punto, `~` y guion.
 */
function assertValidTokenValue(nombre: string, valor: unknown): asserts valor is string {
    if (typeof valor !== 'string' || valor.length === 0 || valor.length > LARGO_MAXIMO_TOKEN || !VALOR_DE_TOKEN_VALIDO.test(valor)) {
        throw new TypeError(`${nombre} no es un valor válido para una cookie`);
    }
}

/**
 * Calcula cuántos segundos le restan a la sesión, sin pasar de las 12 horas ni bajar de 1 segundo.
 *
 * @param venceEn - Momento en que vence la sesión.
 * @param ahora - Momento actual.
 * @returns Segundos enteros de vigencia para las cookies que duran lo que la sesión.
 * @throws {RangeError} Si `venceEn` o `ahora` no son una fecha válida.
 */
function computeSessionSeconds(venceEn: Date, ahora: Date): number {
    if (!(venceEn instanceof Date) || Number.isNaN(venceEn.getTime())) {
        throw new RangeError('venceEn debe ser una fecha válida');
    }
    if (!(ahora instanceof Date) || Number.isNaN(ahora.getTime())) {
        throw new RangeError('ahora debe ser una fecha válida');
    }
    const restantes = Math.floor((venceEn.getTime() - ahora.getTime()) / 1000);
    return Math.min(DURACION_SESION_SEGUNDOS, Math.max(VIGENCIA_MINIMA_SEGUNDOS, restantes));
}

/**
 * Entrega las tres cookies de una sesión en la respuesta (HT-11): el token de acceso y el de renovación,
 * ambos `HttpOnly` para que un script de la página no pueda leerlos, y el token anti-CSRF, legible por la web
 * para que lo devuelva en un encabezado. Es el único lugar que escribe estas cookies. No escribe en el
 * cuerpo: ningún token viaja en él. La cookie del token de renovación y la anti-CSRF duran hasta que venza la
 * sesión, no 12 horas desde ahora, así que renovar no alarga la sesión.
 *
 * @param res - Respuesta de Express donde se escriben los `Set-Cookie`.
 * @param opciones - Los dos tokens, el id de la sesión y su vencimiento.
 * @param ahora - Momento actual; por defecto, la hora del servidor. Las pruebas lo fijan.
 * @throws {TypeError} Si algún token está vacío, es muy largo o trae caracteres que una cookie no admite sin codificar.
 * @throws {RangeError} Si `sesionId` no es un entero positivo seguro, o `venceEn` o `ahora` no son una fecha válida.
 *   Se comprueba todo antes de escribir la primera cookie.
 */
export function setAuthCookies(
    res: Response,
    { tokenAcceso, tokenRenovacion, sesionId, venceEn }: OpcionesCookiesSesion,
    ahora: Date = new Date(),
): void {
    assertValidTokenValue('El token de acceso', tokenAcceso);
    assertValidTokenValue('El token de renovación', tokenRenovacion);
    const segundosSesion = computeSessionSeconds(venceEn, ahora);
    // Se crea antes de escribir nada: si el id no es válido, la respuesta no queda con cookies a medias
    const tokenCsrf = createCsrfToken(sesionId);

    res.cookie(COOKIE_TOKEN_ACCESO, tokenAcceso, {
        ...buildBaseOptions(RUTA_COOKIE_TOKEN_ACCESO),
        httpOnly: true,
        maxAge: DURACION_TOKEN_ACCESO_SEGUNDOS * 1000,
    });
    res.cookie(COOKIE_TOKEN_RENOVACION, tokenRenovacion, {
        ...buildBaseOptions(RUTA_COOKIE_TOKEN_RENOVACION),
        httpOnly: true,
        maxAge: segundosSesion * 1000,
    });
    res.cookie(COOKIE_TOKEN_CSRF, tokenCsrf, {
        ...buildBaseOptions(RUTA_COOKIE_TOKEN_CSRF),
        httpOnly: false,
        maxAge: segundosSesion * 1000,
    });
}

/**
 * Vence las tres cookies de sesión en la respuesta, con las mismas rutas y atributos con que se entregaron
 * (un `clearCookie` con otra ruta no borraría nada). Es segura de llamar aunque la petición no trajera cookies.
 *
 * @param res - Respuesta de Express donde se escriben los `Set-Cookie`.
 */
export function clearAuthCookies(res: Response): void {
    res.clearCookie(COOKIE_TOKEN_ACCESO, { ...buildBaseOptions(RUTA_COOKIE_TOKEN_ACCESO), httpOnly: true });
    res.clearCookie(COOKIE_TOKEN_RENOVACION, { ...buildBaseOptions(RUTA_COOKIE_TOKEN_RENOVACION), httpOnly: true });
    res.clearCookie(COOKIE_TOKEN_CSRF, { ...buildBaseOptions(RUTA_COOKIE_TOKEN_CSRF), httpOnly: false });
}
