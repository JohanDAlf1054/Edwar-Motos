import { COOKIE_TOKEN_ACCESO, COOKIE_TOKEN_CSRF, COOKIE_TOKEN_RENOVACION } from '@edwar-motos/shared';
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { hasAuthCookie, readRequestCookie } from '../cookies-peticion.js';

/**
 * Arma una petición mínima con el encabezado `Cookie` dado.
 *
 * @param cookie - Valor del encabezado, o `undefined` si la petición no lo trae.
 * @returns Un objeto que basta para los helpers, que solo leen `headers.cookie`.
 */
function buildRequest(cookie?: string): Request {
    return { headers: cookie === undefined ? {} : { cookie } } as unknown as Request;
}

describe('readRequestCookie', () => {
    it('devuelve el valor de la cookie pedida entre otras', () => {
        expect(readRequestCookie(buildRequest('tema=oscuro; token_csrf=abc; otra=1'), COOKIE_TOKEN_CSRF)).toBe('abc');
    });

    it('devuelve undefined si la petición no trae el encabezado Cookie', () => {
        expect(readRequestCookie(buildRequest(), COOKIE_TOKEN_CSRF)).toBeUndefined();
    });

    it('devuelve undefined si la cookie falta', () => {
        expect(readRequestCookie(buildRequest('tema=oscuro'), COOKIE_TOKEN_CSRF)).toBeUndefined();
    });

    it('devuelve undefined si la cookie está vacía', () => {
        expect(readRequestCookie(buildRequest(`${COOKIE_TOKEN_CSRF}=`), COOKIE_TOKEN_CSRF)).toBeUndefined();
    });

    it('si la cookie viene repetida cuenta la primera, aunque esté vacía', () => {
        expect(readRequestCookie(buildRequest('token_csrf=uno; token_csrf=dos'), COOKIE_TOKEN_CSRF)).toBe('uno');
        expect(readRequestCookie(buildRequest('token_csrf=; token_csrf=dos'), COOKIE_TOKEN_CSRF)).toBeUndefined();
    });

    it('no confunde nombres que solo se parecen', () => {
        expect(readRequestCookie(buildRequest('x_token_csrf=1; token_csrf2=2'), COOKIE_TOKEN_CSRF)).toBeUndefined();
    });

    it('no devuelve propiedades heredadas de Object', () => {
        expect(readRequestCookie(buildRequest('a=1'), 'constructor')).toBeUndefined();
        expect(readRequestCookie(buildRequest('a=1'), '__proto__')).toBeUndefined();
    });
});

describe('hasAuthCookie', () => {
    it.each([COOKIE_TOKEN_ACCESO, COOKIE_TOKEN_RENOVACION])('es true con la cookie %s', (nombre) => {
        expect(hasAuthCookie(buildRequest(`${nombre}=valor`))).toBe(true);
    });

    it.each([COOKIE_TOKEN_ACCESO, COOKIE_TOKEN_RENOVACION])('es true con la cookie %s vacía: la controla quien ataca', (nombre) => {
        expect(hasAuthCookie(buildRequest(`${nombre}=`))).toBe(true);
    });

    it('es false sin el encabezado Cookie', () => {
        expect(hasAuthCookie(buildRequest())).toBe(false);
    });

    it('es false con cookies ajenas a la autenticación, también la anti-CSRF sola', () => {
        expect(hasAuthCookie(buildRequest('tema=oscuro; otra=1'))).toBe(false);
        expect(hasAuthCookie(buildRequest(`${COOKIE_TOKEN_CSRF}=abc`))).toBe(false);
    });

    it('es false con un nombre que solo se parece', () => {
        expect(hasAuthCookie(buildRequest('x_token_acceso=1'))).toBe(false);
    });
});
