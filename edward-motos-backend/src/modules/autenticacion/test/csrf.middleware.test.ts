import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
    COOKIE_TOKEN_ACCESO,
    COOKIE_TOKEN_CSRF,
    COOKIE_TOKEN_RENOVACION,
    ENCABEZADO_CSRF,
    MENSAJE_CSRF_INVALIDO,
    respuestaErrorSchema,
} from '@edwar-motos/shared';
import express from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createCapturedLogger } from '../../../test-utils/log-capture.js';

let createRequireCsrf: typeof import('../csrf.middleware.js').createRequireCsrf;
let requireCsrf: typeof import('../csrf.middleware.js').requireCsrf;
let RUTAS_SIN_CSRF: typeof import('../csrf.middleware.js').RUTAS_SIN_CSRF;
let createCsrfToken: typeof import('../token-csrf.js').createCsrfToken;
let signAccessToken: typeof import('../token-acceso.js').signAccessToken;
let createErrorHandler: typeof import('../../../errors/error-handler.js').createErrorHandler;
let validateRequest: typeof import('../../../http/validate.js').validateRequest;

beforeAll(async () => {
    // env.ts solo exige que existan: estas pruebas no abren ninguna conexión
    process.env.DATABASE_URL ??= 'postgresql://usuario:clave@localhost:5433/edwar';
    process.env.MONGODB_URI ??= 'mongodb://localhost:27017/edwar?replicaSet=rs0';
    ({ createRequireCsrf, requireCsrf, RUTAS_SIN_CSRF } = await import('../csrf.middleware.js'));
    ({ createCsrfToken } = await import('../token-csrf.js'));
    ({ signAccessToken } = await import('../token-acceso.js'));
    ({ createErrorHandler } = await import('../../../errors/error-handler.js'));
    ({ validateRequest } = await import('../../../http/validate.js'));
});

const CUERPO_403 = { codigo: 'CSRF_INVALIDO', mensaje: MENSAJE_CSRF_INVALIDO };

/**
 * Arma una aplicación que imita `/api/v1`: `requireCsrf` primero y después una operación espía que responde 200
 * a cualquier ruta. Representa la operación que no debe ejecutarse si la petición se rechaza.
 *
 * @param middleware - Middleware anti-CSRF a probar; por defecto, el de la API (sin rutas exentas).
 * @returns La aplicación, el espía de la operación y el logger capturado.
 */
function buildApp(middleware: ReturnType<typeof createRequireCsrf> = requireCsrf) {
    const operacion = vi.fn((_req: unknown, res: express.Response) => {
        res.json({ ejecutada: true });
    });
    const captura = createCapturedLogger();
    const app = express();
    app.use(express.json());
    const v1 = express.Router();
    v1.use(middleware);
    v1.post('/validada', validateRequest({ body: z.strictObject({ nombre: z.string().min(3) }) }), operacion);
    v1.all('/{*ruta}', operacion);
    app.use('/api/v1', v1);
    app.use(createErrorHandler(captura.logger));
    return { app, operacion, captura };
}

/**
 * Arma el encabezado `Cookie` con las cookies dadas.
 *
 * @param cookies - Pares nombre-valor; los que valgan `undefined` se omiten.
 * @returns El valor del encabezado.
 */
function buildCookieHeader(cookies: Record<string, string | undefined>): string {
    return Object.entries(cookies)
        .filter((par): par is [string, string] => par[1] !== undefined)
        .map(([nombre, valor]) => `${nombre}=${valor}`)
        .join('; ');
}

/**
 * Envía una petición con cookies y, si se da, el encabezado anti-CSRF.
 *
 * @param app - Aplicación a probar.
 * @param metodo - Método HTTP.
 * @param ruta - Ruta.
 * @param opciones - Cookies y valor del encabezado.
 * @returns La respuesta de Supertest.
 */
async function send(
    app: express.Express,
    metodo: 'get' | 'head' | 'options' | 'post' | 'put' | 'patch' | 'delete',
    ruta: string,
    { cookies = {}, encabezado }: { cookies?: Record<string, string | undefined>; encabezado?: string } = {},
) {
    let peticion = request(app)[metodo](ruta);
    const cookie = buildCookieHeader(cookies);
    if (cookie) {
        peticion = peticion.set('Cookie', cookie);
    }
    if (encabezado !== undefined) {
        peticion = peticion.set(ENCABEZADO_CSRF, encabezado);
    }
    return peticion;
}

describe('requireCsrf con un token anti-CSRF válido', () => {
    it('deja pasar un POST con las cookies de sesión y el encabezado igual a la cookie', async () => {
        const { app, operacion } = buildApp();
        const csrf = createCsrfToken(1);
        const acceso = await signAccessToken({ usuarioId: 9, sesionId: 1 });

        const res = await send(app, 'post', '/api/v1/cosas', {
            cookies: { [COOKIE_TOKEN_ACCESO]: acceso, [COOKIE_TOKEN_CSRF]: csrf },
            encabezado: csrf,
        });

        expect(res.status).toBe(200);
        expect(operacion).toHaveBeenCalledTimes(1);
    });

    it('lo deja pasar con solo la cookie de renovación (la renovación del token no tiene token de acceso)', async () => {
        const { app } = buildApp();
        const csrf = createCsrfToken(4);

        const res = await send(app, 'post', '/api/v1/auth/refresh', {
            cookies: { [COOKIE_TOKEN_RENOVACION]: 'renovacion', [COOKIE_TOKEN_CSRF]: csrf },
            encabezado: csrf,
        });

        expect(res.status).toBe(200);
    });

    it.each(['post', 'put', 'patch', 'delete'] as const)('lo exige y lo acepta en %s', async (metodo) => {
        const { app } = buildApp();
        const csrf = createCsrfToken(1);
        const cookies = { [COOKIE_TOKEN_RENOVACION]: 'r', [COOKIE_TOKEN_CSRF]: csrf };

        const sin = await send(app, metodo, '/api/v1/cosas', { cookies });
        const con = await send(app, metodo, '/api/v1/cosas', { cookies, encabezado: csrf });

        expect(sin.status).toBe(403);
        expect(sin.body).toEqual(CUERPO_403);
        expect(con.status).toBe(200);
    });
});

describe('requireCsrf rechaza con 403 CSRF_INVALIDO', () => {
    it('un POST desde otro sitio: cookies del usuario y sin el encabezado, y la operación no se ejecuta', async () => {
        const { app, operacion } = buildApp();
        const acceso = await signAccessToken({ usuarioId: 9, sesionId: 1 });

        const res = await send(app, 'post', '/api/v1/cosas', { cookies: { [COOKIE_TOKEN_ACCESO]: acceso } });

        expect(res.status).toBe(403);
        expect(res.body).toEqual(CUERPO_403);
        expect(respuestaErrorSchema.safeParse(res.body).success).toBe(true);
        expect(operacion).not.toHaveBeenCalled();
    });

    it('un DELETE con la cookie anti-CSRF pero sin el encabezado', async () => {
        const { app } = buildApp();
        const csrf = createCsrfToken(1);

        const res = await send(app, 'delete', '/api/v1/cosas', {
            cookies: { [COOKIE_TOKEN_RENOVACION]: 'r', [COOKIE_TOKEN_CSRF]: csrf },
        });

        expect(res.status).toBe(403);
    });

    it('un PATCH con el encabezado pero sin la cookie anti-CSRF', async () => {
        const { app } = buildApp();
        const csrf = createCsrfToken(1);
        const acceso = await signAccessToken({ usuarioId: 9, sesionId: 1 });

        const res = await send(app, 'patch', '/api/v1/cosas', {
            cookies: { [COOKIE_TOKEN_ACCESO]: acceso },
            encabezado: csrf,
        });

        expect(res.status).toBe(403);
    });

    it('encabezado y cookie distintos, aunque los dos sean tokens válidos de la misma sesión', async () => {
        const { app } = buildApp();
        const uno = createCsrfToken(1);
        const dos = createCsrfToken(1);
        const acceso = await signAccessToken({ usuarioId: 9, sesionId: 1 });

        const res = await send(app, 'post', '/api/v1/cosas', {
            cookies: { [COOKIE_TOKEN_ACCESO]: acceso, [COOKIE_TOKEN_CSRF]: uno },
            encabezado: dos,
        });

        expect(res.status).toBe(403);
    });

    it('un valor fabricado, igual en la cookie y en el encabezado: la firma no es válida', async () => {
        const { app } = buildApp();
        const falso = `1.${'A'.repeat(43)}.${'B'.repeat(43)}`;

        const res = await send(app, 'post', '/api/v1/cosas', {
            cookies: { [COOKIE_TOKEN_RENOVACION]: 'r', [COOKIE_TOKEN_CSRF]: falso },
            encabezado: falso,
        });

        expect(res.status).toBe(403);
    });

    it('un token válido de otra sesión distinta a la del token de acceso', async () => {
        const { app } = buildApp();
        const deOtraSesion = createCsrfToken(2);
        const acceso = await signAccessToken({ usuarioId: 9, sesionId: 1 });

        const res = await send(app, 'post', '/api/v1/cosas', {
            cookies: { [COOKIE_TOKEN_ACCESO]: acceso, [COOKIE_TOKEN_CSRF]: deOtraSesion },
            encabezado: deOtraSesion,
        });

        expect(res.status).toBe(403);
    });

    it('con la cookie de acceso alterada y sin token anti-CSRF da 403, no 401', async () => {
        const { app } = buildApp();
        const acceso = await signAccessToken({ usuarioId: 9, sesionId: 1 });

        const res = await send(app, 'post', '/api/v1/cosas', { cookies: { [COOKIE_TOKEN_ACCESO]: `${acceso}x` } });

        expect(res.status).toBe(403);
        expect(res.body).toEqual(CUERPO_403);
    });

    it('con solo la cookie de renovación y sin token anti-CSRF', async () => {
        const { app } = buildApp();

        const res = await send(app, 'post', '/api/v1/auth/refresh', { cookies: { [COOKIE_TOKEN_RENOVACION]: 'r' } });

        expect(res.status).toBe(403);
    });

    it('con la cookie de acceso vacía: una cookie vacía cuenta como presente', async () => {
        const { app } = buildApp();

        const res = await send(app, 'post', '/api/v1/cosas', { cookies: { [COOKIE_TOKEN_ACCESO]: '' } });

        expect(res.status).toBe(403);
    });

    it.each([
        ['vacío', ''],
        ['con un texto cualquiera', 'hola'],
        ['con la forma de dos tokens separados por coma', `${createCsrfTokenLazy()}, ${createCsrfTokenLazy()}`],
        ['largo (5000 caracteres)', 'A'.repeat(5000)],
    ])('con un encabezado %s', async (_descripcion, encabezado) => {
        const { app } = buildApp();
        const csrf = createCsrfToken(1);

        const res = await send(app, 'post', '/api/v1/cosas', {
            cookies: { [COOKIE_TOKEN_RENOVACION]: 'r', [COOKIE_TOKEN_CSRF]: csrf },
            encabezado,
        });

        expect(res.status).toBe(403);
    });

    it('con un encabezado repetido (dos líneas), aunque una de ellas sea válida', async () => {
        const { app } = buildApp();
        const csrf = createCsrfToken(1);
        const servidor = app.listen(0);
        try {
            const { port } = servidor.address() as AddressInfo;
            const estado = await new Promise<number>((resolver, rechazar) => {
                const peticion = http.request(
                    {
                        port,
                        method: 'POST',
                        path: '/api/v1/cosas',
                        headers: {
                            cookie: `${COOKIE_TOKEN_RENOVACION}=r; ${COOKIE_TOKEN_CSRF}=${csrf}`,
                            [ENCABEZADO_CSRF]: [csrf, csrf],
                        },
                    },
                    (respuesta) => {
                        respuesta.resume();
                        resolver(respuesta.statusCode ?? 0);
                    },
                );
                peticion.on('error', rechazar);
                peticion.end();
            });

            expect(estado).toBe(403);
        } finally {
            servidor.close();
        }
    });

    it('con la cookie anti-CSRF con la forma de dos tokens o vacía', async () => {
        const { app } = buildApp();
        const csrf = createCsrfToken(1);

        for (const cookie of ['', `${csrf}, ${csrf}`, 'x'.repeat(5000)]) {
            const res = await send(app, 'post', '/api/v1/cosas', {
                cookies: { [COOKIE_TOKEN_RENOVACION]: 'r', [COOKIE_TOKEN_CSRF]: cookie },
                encabezado: csrf,
            });
            expect(res.status).toBe(403);
        }
    });

    it('si la cookie anti-CSRF viene repetida cuenta la primera', async () => {
        const { app } = buildApp();
        const buena = createCsrfToken(1);
        const otra = createCsrfToken(1);

        const conLaPrimeraBuena = await request(app)
            .post('/api/v1/cosas')
            .set('Cookie', `${COOKIE_TOKEN_RENOVACION}=r; ${COOKIE_TOKEN_CSRF}=${buena}; ${COOKIE_TOKEN_CSRF}=${otra}`)
            .set(ENCABEZADO_CSRF, buena);
        const conLaPrimeraMala = await request(app)
            .post('/api/v1/cosas')
            .set('Cookie', `${COOKIE_TOKEN_RENOVACION}=r; ${COOKIE_TOKEN_CSRF}=${otra}; ${COOKIE_TOKEN_CSRF}=${buena}`)
            .set(ENCABEZADO_CSRF, buena);

        expect(conLaPrimeraBuena.status).toBe(200);
        expect(conLaPrimeraMala.status).toBe(403);
    });

    it('con el mismo cuerpo en todas las causas', async () => {
        const { app } = buildApp();
        const csrf = createCsrfToken(1);
        const otraSesion = createCsrfToken(2);
        const acceso = await signAccessToken({ usuarioId: 9, sesionId: 1 });
        const falso = `1.${'A'.repeat(43)}.${'B'.repeat(43)}`;

        const respuestas = await Promise.all([
            send(app, 'post', '/api/v1/cosas', { cookies: { [COOKIE_TOKEN_ACCESO]: acceso } }),
            send(app, 'post', '/api/v1/cosas', { cookies: { [COOKIE_TOKEN_ACCESO]: acceso }, encabezado: csrf }),
            send(app, 'post', '/api/v1/cosas', {
                cookies: { [COOKIE_TOKEN_ACCESO]: acceso, [COOKIE_TOKEN_CSRF]: falso },
                encabezado: falso,
            }),
            send(app, 'post', '/api/v1/cosas', {
                cookies: { [COOKIE_TOKEN_ACCESO]: acceso, [COOKIE_TOKEN_CSRF]: otraSesion },
                encabezado: otraSesion,
            }),
        ]);

        for (const res of respuestas) {
            expect(res.status).toBe(403);
            expect(res.body).toEqual(CUERPO_403);
        }
        expect(JSON.stringify(CUERPO_403).toLowerCase()).not.toMatch(/firma|sesi[oó]n|cookie|encabezado/);
    });

    it('no entrega ni renueva cookies', async () => {
        const { app } = buildApp();

        const res = await send(app, 'post', '/api/v1/cosas', { cookies: { [COOKIE_TOKEN_RENOVACION]: 'r' } });

        expect(res.status).toBe(403);
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('se decide antes que la validación del cuerpo: 403 y no 400', async () => {
        const { app, operacion } = buildApp();

        const res = await request(app)
            .post('/api/v1/validada')
            .set('Cookie', `${COOKIE_TOKEN_RENOVACION}=r`)
            .send({ nombre: 'x', sobra: true });

        expect(res.status).toBe(403);
        expect(res.body.codigo).toBe('CSRF_INVALIDO');
        expect(operacion).not.toHaveBeenCalled();
    });

    it('con un token válido sigue la validación normal: 400 con el cuerpo inválido', async () => {
        const { app } = buildApp();
        const csrf = createCsrfToken(1);

        const res = await request(app)
            .post('/api/v1/validada')
            .set('Cookie', `${COOKIE_TOKEN_RENOVACION}=r; ${COOKIE_TOKEN_CSRF}=${csrf}`)
            .set(ENCABEZADO_CSRF, csrf)
            .send({ nombre: 'x' });

        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('VALIDACION');
    });

    it('un método poco común (PROPFIND) también exige el token', async () => {
        const { app } = buildApp();

        const res = await request(app).propfind('/api/v1/cosas').set('Cookie', `${COOKIE_TOKEN_RENOVACION}=r`);

        expect(res.status).toBe(403);
    });
});

describe('requireCsrf con un token de acceso que no se puede verificar', () => {
    it('con un token anti-CSRF válido no lo compara: el 401 lo decide requireAuth', async () => {
        const { app } = buildApp();
        const csrf = createCsrfToken(1);
        const acceso = await signAccessToken({ usuarioId: 9, sesionId: 7 });

        const alterado = await send(app, 'post', '/api/v1/cosas', {
            cookies: { [COOKIE_TOKEN_ACCESO]: `${acceso}x`, [COOKIE_TOKEN_CSRF]: csrf },
            encabezado: csrf,
        });
        const vencido = await send(app, 'post', '/api/v1/cosas', {
            cookies: {
                [COOKIE_TOKEN_ACCESO]: await signAccessToken({ usuarioId: 9, sesionId: 7 }, new Date(Date.now() - 3_600_000)),
                [COOKIE_TOKEN_CSRF]: csrf,
            },
            encabezado: csrf,
        });

        expect(alterado.status).toBe(200);
        expect(vencido.status).toBe(200);
    });
});

describe('requireCsrf no actúa', () => {
    it.each(['get', 'head', 'options'] as const)('con %s y cookies de sesión, sin token anti-CSRF', async (metodo) => {
        const { app } = buildApp();
        const acceso = await signAccessToken({ usuarioId: 9, sesionId: 1 });

        const res = await send(app, metodo, '/api/v1/cosas', { cookies: { [COOKIE_TOKEN_ACCESO]: acceso } });

        expect(res.status).not.toBe(403);
    });

    it('con un POST sin ninguna cookie: la ruta protegida responderá 401, no 403', async () => {
        const { app, operacion } = buildApp();

        const res = await send(app, 'post', '/api/v1/cosas');

        expect(res.status).toBe(200);
        expect(operacion).toHaveBeenCalledTimes(1);
    });

    it('con un POST que trae solo cookies ajenas, o solo la anti-CSRF', async () => {
        const { app } = buildApp();

        const ajenas = await send(app, 'post', '/api/v1/cosas', { cookies: { tema: 'oscuro', otra: '1' } });
        const soloCsrf = await send(app, 'post', '/api/v1/cosas', { cookies: { [COOKIE_TOKEN_CSRF]: createCsrfToken(1) } });

        expect(ajenas.status).toBe(200);
        expect(soloCsrf.status).toBe(200);
    });
});

describe('requireCsrf con rutas exentas', () => {
    const exentas = [{ metodo: 'POST', ruta: '/api/v1/auth/exenta' }];

    it('no exige el token a la ruta exenta, con cookies de una sesión anterior y sin token anti-CSRF', async () => {
        const { app, operacion } = buildApp(createRequireCsrf(exentas));

        const res = await send(app, 'post', '/api/v1/auth/exenta', { cookies: { [COOKIE_TOKEN_RENOVACION]: 'vieja' } });

        expect(res.status).toBe(200);
        expect(operacion).toHaveBeenCalledTimes(1);
    });

    it.each(['/api/v1/auth/exenta/', '/api/v1/AUTH/Exenta', '/api/v1/auth/exenta?x=1'])(
        'la exención vale con la variante %s, que el enrutador trata como la misma ruta',
        async (ruta) => {
            const { app } = buildApp(createRequireCsrf(exentas));

            const res = await send(app, 'post', ruta, { cookies: { [COOKIE_TOKEN_RENOVACION]: 'vieja' } });

            expect(res.status).toBe(200);
        },
    );

    it.each([
        ['otro método', 'put', '/api/v1/auth/exenta'],
        ['una ruta que solo empieza igual', 'post', '/api/v1/auth/exenta-2'],
        ['un tramo más', 'post', '/api/v1/auth/exenta/mas'],
        ['otro prefijo', 'post', '/api/v1/otra/auth/exenta'],
        ['la ruta sin /api/v1', 'post', '/api/v1/exenta'],
        ['una barra doble', 'post', '/api/v1//auth/exenta'],
    ])('no exime a una ruta parecida: %s', async (_descripcion, metodo, ruta) => {
        const { app } = buildApp(createRequireCsrf(exentas));

        const res = await send(app, metodo as 'post' | 'put', ruta, { cookies: { [COOKIE_TOKEN_RENOVACION]: 'vieja' } });

        expect(res.status).toBe(403);
    });

    it('la lista de la API solo exime el inicio de sesión y está congelada', () => {
        expect(RUTAS_SIN_CSRF).toEqual([{ metodo: 'POST', ruta: '/api/v1/auth/login' }]);
        expect(Object.isFrozen(RUTAS_SIN_CSRF)).toBe(true);
    });
});

describe('requireCsrf y el registro técnico', () => {
    it('ninguna línea del registro contiene el token anti-CSRF ni el de acceso, en un rechazo ni en una aceptación', async () => {
        const { app, captura } = buildApp();
        const csrf = createCsrfToken(1);
        const otro = createCsrfToken(1);
        const acceso = await signAccessToken({ usuarioId: 9, sesionId: 1 });
        const cookies = { [COOKIE_TOKEN_ACCESO]: acceso, [COOKIE_TOKEN_CSRF]: csrf };

        await send(app, 'post', '/api/v1/cosas', { cookies, encabezado: otro });
        await send(app, 'post', '/api/v1/cosas', { cookies, encabezado: csrf });

        for (const secreto of [csrf, otro, acceso]) {
            expect(captura.texto).not.toContain(secreto);
        }
    });
});

/**
 * Crea un token anti-CSRF válido al evaluar la tabla de casos, antes de que corra `beforeAll`: no se puede
 * usar `createCsrfToken` ahí, así que se devuelve un texto con la forma de un token.
 *
 * @returns Un texto con la forma de un token anti-CSRF.
 */
function createCsrfTokenLazy(): string {
    return `1.${'C'.repeat(43)}.${'D'.repeat(43)}`;
}
