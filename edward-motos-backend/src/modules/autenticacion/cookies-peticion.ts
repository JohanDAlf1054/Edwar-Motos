import { COOKIE_TOKEN_ACCESO, COOKIE_TOKEN_RENOVACION } from '@edwar-motos/shared';
import { parseCookie, type Cookies } from 'cookie';
import type { Request } from 'express';

/**
 * Lee las cookies del encabezado `Cookie` de la petición, sin `cookie-parser`: ninguna otra ruta las necesita y
 * el registro técnico no debe poder leerlas. Si una cookie viene repetida cuenta la primera, que es la que el
 * navegador ordena como más específica.
 *
 * @param req - Petición de Express.
 * @returns Las cookies por nombre; un objeto vacío si la petición no trae el encabezado.
 */
function parseRequestCookies(req: Request): Cookies {
    const cabecera = req.headers.cookie;
    return cabecera ? parseCookie(cabecera) : {};
}

/**
 * Lee el valor de una cookie de la petición.
 *
 * @param req - Petición de Express.
 * @param nombre - Nombre de la cookie.
 * @returns El valor, o `undefined` si la cookie falta o está vacía.
 */
export function readRequestCookie(req: Request, nombre: string): string | undefined {
    const valor = parseRequestCookies(req)[nombre];
    return valor ? valor : undefined;
}

/**
 * Indica si la petición trae alguna cookie de autenticación (la del token de acceso o la del de renovación),
 * aunque esté vacía: una cookie vacía también la controla quien ataca, así que no se trata como ausente. De
 * ella depende que se exija el token anti-CSRF (HT-11).
 *
 * @param req - Petición de Express.
 * @returns `true` si trae al menos una de las dos cookies de sesión.
 */
export function hasAuthCookie(req: Request): boolean {
    const cookies = parseRequestCookies(req);
    return Object.hasOwn(cookies, COOKIE_TOKEN_ACCESO) || Object.hasOwn(cookies, COOKIE_TOKEN_RENOVACION);
}
