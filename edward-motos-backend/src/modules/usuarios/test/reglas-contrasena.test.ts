import {
    contrasenaNuevaSchema,
    createStrictObjectSchema,
    respuestaErrorValidacionSchema,
} from '@edwar-motos/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getValidatedInput, validateRequest } from '../../../http/validate.js';
import { createCapturedLogger } from '../../../test-utils/log-capture.js';
import { dropTestDatabase, openTestDatabase } from '../../../test-utils/mongo.js';
import { setPostgresTestUrl } from '../../../test-utils/postgres.js';

let createApp: typeof import('../../../app.js').createApp;

beforeAll(async () => {
    setPostgresTestUrl();
    await openTestDatabase();
    // Importación diferida: env.ts valida las variables al evaluarse
    ({ createApp } = await import('../../../app.js'));
});

afterAll(async () => {
    const { disconnectPrisma } = await import('../../../db/prisma.js');
    await disconnectPrisma();
    await dropTestDatabase();
});

/**
 * Arma la API con una ruta auxiliar que recibe una contraseña nueva. Todavía no hay rutas reales que la
 * reciban (llegan con HU-015, HU-016 y HU-018), y se envía directo a la API, sin pasar por la web.
 *
 * @returns La aplicación, la captura del logger y las contraseñas que llegaron a la operación.
 */
function buildApp() {
    const captura = createCapturedLogger();
    const recibidas: string[] = [];
    const app = createApp({
        logger: captura.logger,
        extraPublicRoutes: (router) => {
            router.post(
                '/contrasena-de-prueba',
                validateRequest({ body: createStrictObjectSchema({ contrasena: contrasenaNuevaSchema }) }),
                (_req, res) => {
                    recibidas.push(getValidatedInput<{ body: { contrasena: string } }>(res).body.contrasena);
                    res.status(204).end();
                },
            );
        },
    });
    return { app, captura, recibidas };
}

/**
 * Envía un cuerpo a la ruta auxiliar.
 *
 * @param app - Aplicación armada por `buildApp`.
 * @param cuerpo - Cuerpo JSON de la petición.
 * @returns La respuesta.
 */
function sendPassword(app: ReturnType<typeof buildApp>['app'], cuerpo: object) {
    return request(app).post('/api/v1/contrasena-de-prueba').send(cuerpo);
}

/**
 * Comprueba que la respuesta es un 400 `VALIDACION` sobre la contraseña y devuelve sus mensajes.
 *
 * @param respuesta - Respuesta de la ruta auxiliar.
 * @returns Los mensajes, en el orden de la respuesta.
 */
function readPasswordMessages(respuesta: request.Response): string[] {
    expect(respuesta.status).toBe(400);
    const cuerpo = respuestaErrorValidacionSchema.parse(respuesta.body);
    expect(cuerpo.errores.every((error) => error.campo === 'contrasena')).toBe(true);
    return cuerpo.errores.map((error) => error.mensaje);
}

describe('reglas de una contraseña nueva en la API (RNF04, HT-04)', () => {
    it('acepta una contraseña válida y la entrega a la operación sin modificarla', async () => {
        const { app, recibidas } = buildApp();

        const respuesta = await sendPassword(app, { contrasena: '  Segura.2026  ' });

        expect(respuesta.status).toBe(204);
        expect(recibidas).toEqual(['  Segura.2026  ']);
    });

    it('indica la única regla incumplida', async () => {
        const { app, recibidas } = buildApp();

        const respuesta = await sendPassword(app, { contrasena: 'Segura2026' });

        expect(readPasswordMessages(respuesta)).toEqual(['La contraseña debe incluir al menos un símbolo.']);
        expect(recibidas).toEqual([]);
    });

    it('indica a la vez todas las reglas incumplidas', async () => {
        const { app } = buildApp();

        const respuesta = await sendPassword(app, { contrasena: 'abc' });

        expect(readPasswordMessages(respuesta)).toEqual([
            'La contraseña debe tener al menos 8 caracteres.',
            'La contraseña debe incluir al menos una letra mayúscula.',
            'La contraseña debe incluir al menos un número.',
            'La contraseña debe incluir al menos un símbolo.',
        ]);
    });

    it('rechaza una contraseña de más de 128 caracteres', async () => {
        const { app } = buildApp();

        const respuesta = await sendPassword(app, { contrasena: `A1!${'x'.repeat(126)}` });

        expect(readPasswordMessages(respuesta)).toEqual(['La contraseña no puede superar los 128 caracteres.']);
    });

    it.each([
        ['no viene', {}],
        ['es un número', { contrasena: 12345678 }],
        ['es un objeto', { contrasena: { $ne: null } }],
        ['es null', { contrasena: null }],
    ])('pide la contraseña si %s', async (_caso, cuerpo) => {
        const { app, recibidas } = buildApp();

        const respuesta = await sendPassword(app, cuerpo);

        expect(readPasswordMessages(respuesta)).toEqual(['La contraseña es obligatoria.']);
        expect(recibidas).toEqual([]);
    });

    it('rechaza un sustituto UTF-16 sin su pareja', async () => {
        const { app } = buildApp();

        const respuesta = await sendPassword(app, { contrasena: `Segura.2026${String.fromCharCode(0xd800)}` });

        expect(readPasswordMessages(respuesta)).toEqual(['La contraseña contiene caracteres no válidos.']);
    });

    it.each([
        ['un salto de línea', 0x0a],
        ['un carácter nulo', 0x00],
    ])('rechaza una contraseña con %s', async (_caso, codigo) => {
        const { app, recibidas } = buildApp();

        const respuesta = await sendPassword(app, { contrasena: `Segura.2026${String.fromCharCode(codigo)}` });

        expect(readPasswordMessages(respuesta)).toEqual(['La contraseña contiene caracteres no válidos.']);
        expect(recibidas).toEqual([]);
    });

    it('rechaza una contraseña que llega con bytes que no son UTF-8, en vez de aceptar otra distinta', async () => {
        const { app, recibidas } = buildApp();

        // En Latin-1 la «ñ» es un solo byte, que al leerse como UTF-8 se cambia por U+FFFD
        const bytes = Buffer.from('{"contrasena":"Contraseña1.x"}', 'latin1');
        const respuesta = await request(app)
            .post('/api/v1/contrasena-de-prueba')
            .set('Content-Type', 'application/json')
            // Sin esto Supertest convertiría el Buffer en un objeto JSON en lugar de enviar sus bytes
            .serialize((cuerpo) => cuerpo as unknown as string)
            .send(bytes as unknown as string);

        expect(readPasswordMessages(respuesta)).toEqual(['La contraseña contiene caracteres no válidos.']);
        expect(recibidas).toEqual([]);
    });

    it('no repite la contraseña rechazada en la respuesta ni en el registro técnico', async () => {
        const { app, captura } = buildApp();
        const centinela = 'centinela-secreta-sin-mayuscula';

        const respuesta = await sendPassword(app, { contrasena: centinela });

        expect(respuesta.status).toBe(400);
        expect(captura.texto).not.toBe(''); // la petición sí se registró
        expect(captura.texto).not.toContain(centinela);
        expect(respuesta.text).not.toContain(centinela);
    });
});
