import { describe, expect, it } from 'vitest';
import {
    COOKIE_TOKEN_ACCESO,
    COOKIE_TOKEN_CSRF,
    COOKIE_TOKEN_RENOVACION,
    ENCABEZADO_CSRF,
    MENSAJE_CSRF_INVALIDO,
    MENSAJE_NO_AUTENTICADO,
} from '../autenticacion.constantes.js';

/** Caracteres que RFC 6265 permite en el nombre de una cookie (un «token» de RFC 2616, sin separadores). */
const NOMBRE_DE_COOKIE_VALIDO = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

describe('COOKIE_TOKEN_ACCESO', () => {
    it('es un nombre de cookie válido, sin espacios, punto y coma ni signo igual', () => {
        expect(COOKIE_TOKEN_ACCESO).toMatch(NOMBRE_DE_COOKIE_VALIDO);
        expect(COOKIE_TOKEN_ACCESO).not.toMatch(/[\s;=,]/);
    });
});

describe('MENSAJE_NO_AUTENTICADO', () => {
    it('tiene texto visible', () => {
        expect(MENSAJE_NO_AUTENTICADO.trim().length).toBeGreaterThan(0);
    });

    it.each(['token', 'firma', 'vencid', 'sesión', 'sesion', 'expir', 'cookie'])(
        'no revela la causa del rechazo: no contiene «%s»',
        (palabra) => {
            expect(MENSAJE_NO_AUTENTICADO.toLowerCase()).not.toContain(palabra);
        },
    );
});

describe('cookies de sesión', () => {
    const NOMBRES = [
        ['COOKIE_TOKEN_ACCESO', COOKIE_TOKEN_ACCESO],
        ['COOKIE_TOKEN_RENOVACION', COOKIE_TOKEN_RENOVACION],
        ['COOKIE_TOKEN_CSRF', COOKIE_TOKEN_CSRF],
    ] as const;

    it.each(NOMBRES)('%s es un nombre de cookie válido', (_constante, nombre) => {
        expect(nombre).toMatch(NOMBRE_DE_COOKIE_VALIDO);
        expect(nombre).not.toMatch(/[\s;=,]/);
    });

    it('las tres cookies tienen nombres distintos', () => {
        expect(new Set(NOMBRES.map(([, nombre]) => nombre)).size).toBe(3);
    });

    it('ninguna cookie usa un prefijo reservado (__Host-, __Secure-)', () => {
        for (const [, nombre] of NOMBRES) {
            expect(nombre).not.toMatch(/^__/);
        }
    });
});

describe('ENCABEZADO_CSRF', () => {
    it('es un nombre de encabezado HTTP válido y está en minúsculas', () => {
        expect(ENCABEZADO_CSRF).toMatch(NOMBRE_DE_COOKIE_VALIDO);
        expect(ENCABEZADO_CSRF).toBe(ENCABEZADO_CSRF.toLowerCase());
    });
});

describe('MENSAJE_CSRF_INVALIDO', () => {
    it('tiene texto visible', () => {
        expect(MENSAJE_CSRF_INVALIDO.trim().length).toBeGreaterThan(0);
    });

    it.each(['token', 'firma', 'sesión', 'sesion', 'cookie', 'encabezado', 'csrf'])(
        'no revela la causa del rechazo: no contiene «%s»',
        (palabra) => {
            expect(MENSAJE_CSRF_INVALIDO.toLowerCase()).not.toContain(palabra);
        },
    );
});
