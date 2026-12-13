import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { validateRequest } from '../../http/validate.js';
import { hashPassword } from '../../modules/usuarios/contrasena.js';
import { createCapturedLogger } from '../../test-utils/log-capture.js';
import { dropTestDatabase, openTestDatabase } from '../../test-utils/mongo.js';
import { setPostgresTestUrl } from '../../test-utils/postgres.js';

let createApp: typeof import('../../app.js').createApp;

beforeAll(async () => {
    setPostgresTestUrl();
    await openTestDatabase();
    // Importación diferida: env.ts valida las variables al evaluarse
    ({ createApp } = await import('../../app.js'));
});

afterAll(async () => {
    const { disconnectPrisma } = await import('../../db/prisma.js');
    await disconnectPrisma();
    await dropTestDatabase();
});

/** Contraseña inventada que no debe aparecer en ningún registro ni respuesta de error (RNF03, HT-03). */
const CENTINELA = 'Centinela.Secreta.9!';

/**
 * Arma la API con el logger capturado y rutas de prueba que reciben una contraseña en el cuerpo.
 *
 * @returns La aplicación, la captura del logger y los hashes que calculó la ruta de éxito.
 */
function buildApp() {
    const captura = createCapturedLogger();
    const hashes: string[] = [];
    const app = createApp({
        logger: captura.logger,
        extraPublicRoutes: (router) => {
            router.post('/exito', async (req, res) => {
                const hash = await hashPassword((req.body as { contrasena: string }).contrasena);
                hashes.push(hash);
                res.status(201).json({ ok: true });
            });
            router.post(
                '/validada',
                validateRequest({ body: z.strictObject({ contrasena: z.string().min(40) }) }),
                (_req, res) => {
                    res.json({ ok: true });
                },
            );
            router.post('/falla', (req, _res, next) => {
                // Un error interno cualquiera, lanzado después de leer el cuerpo
                next(new Error(`fallo procesando la petición de ${req.method}`));
            });
        },
    });
    return { app, captura, hashes };
}

/**
 * Comprueba que ni el registro técnico ni el cuerpo de la respuesta contienen un valor.
 *
 * @param captura - Logger capturado de la prueba.
 * @param cuerpo - Cuerpo de la respuesta, en texto.
 * @param prohibidos - Valores que no deben aparecer.
 */
function expectNoLeak(captura: ReturnType<typeof createCapturedLogger>, cuerpo: string, prohibidos: string[]) {
    expect(captura.texto).not.toBe(''); // la petición sí se registró: la prueba no pasa por vacía
    for (const valor of prohibidos) {
        expect(captura.texto).not.toContain(valor);
        expect(cuerpo).not.toContain(valor);
    }
}

describe('las contraseñas no llegan al registro técnico (RNF03, HT-03)', () => {
    it('una petición exitosa con una contraseña en el cuerpo no la escribe, ni su hash', async () => {
        const { app, captura, hashes } = buildApp();

        const respuesta = await request(app).post('/api/v1/exito').send({ contrasena: CENTINELA });

        expect(respuesta.status).toBe(201);
        expect(hashes).toHaveLength(1);
        expectNoLeak(captura, respuesta.text, [CENTINELA, hashes[0]!]);
    });

    it('una petición rechazada por validación (400) no la escribe ni la devuelve', async () => {
        const { app, captura } = buildApp();

        const respuesta = await request(app).post('/api/v1/validada').send({ contrasena: CENTINELA });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.codigo).toBe('VALIDACION');
        expectNoLeak(captura, respuesta.text, [CENTINELA]);
    });

    it('un campo desconocido con la contraseña como valor se rechaza sin escribir ni devolver el valor', async () => {
        const { app, captura } = buildApp();

        const respuesta = await request(app).post('/api/v1/validada').send({ clave: CENTINELA });

        expect(respuesta.status).toBe(400);
        expectNoLeak(captura, respuesta.text, [CENTINELA]);
    });

    it('un error interno (500) no la escribe ni la devuelve', async () => {
        const { app, captura } = buildApp();

        const respuesta = await request(app).post('/api/v1/falla').send({ contrasena: CENTINELA });

        expect(respuesta.status).toBe(500);
        expect(respuesta.body.codigo).toBe('ERROR_INTERNO');
        expect(captura.lineas.some((linea) => linea.nivel === 'error' || linea.estado === 500)).toBe(true);
        expectNoLeak(captura, respuesta.text, [CENTINELA]);
    });

    it('un JSON roto que contiene la contraseña no la escribe ni la devuelve', async () => {
        const { app, captura } = buildApp();

        const respuesta = await request(app)
            .post('/api/v1/exito')
            .set('Content-Type', 'application/json')
            .send(`{"contrasena":"${CENTINELA}",`);

        expect(respuesta.status).toBe(400);
        expectNoLeak(captura, respuesta.text, [CENTINELA]);
    });

    it('una contraseña enviada en la ruta o en la query no se escribe: la ruta se registra sin query', async () => {
        const { app, captura } = buildApp();

        await request(app).post('/api/v1/exito').query({ contrasena: CENTINELA }).send({ contrasena: 'Otra.Clave.1!' });

        expect(captura.texto).not.toContain(CENTINELA);
    });
});
