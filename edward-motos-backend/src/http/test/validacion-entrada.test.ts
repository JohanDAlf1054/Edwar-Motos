import { createTextSchema, idSchema, respuestaErrorSchema, createStrictObjectSchema } from '@edwar-motos/shared';
import type { Request, Response } from 'express';
import zlib, { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError } from '../../errors/api-error.js';
import { createCapturedLogger } from '../../test-utils/log-capture.js';
import { dropTestDatabase, openTestDatabase } from '../../test-utils/mongo.js';
import { setPostgresTestUrl } from '../../test-utils/postgres.js';
import { requireJsonContent } from '../json-body.js';
import { getValidatedInput, validateRequest } from '../validate.js';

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

/**
 * Arma la aplicación completa con una ruta de prueba `POST /api/v1/prueba/:id` que valida como lo
 * hará una ruta de dominio: cuerpo estricto con texto saneado, un correo, un número acotado y un
 * objeto anidado también estricto; consulta y parámetros estrictos. El controlador es un espía:
 * representa toda escritura en una base de datos, que no debe ocurrir si la validación falla.
 *
 * @returns La aplicación y el espía del controlador.
 */
function buildApp() {
    const controlador = vi.fn();
    const app = createApp({
        logger: createCapturedLogger().logger,
        extraPublicRoutes: (router) => {
            router.post(
                '/prueba/:id',
                validateRequest({
                    params: createStrictObjectSchema({ id: idSchema }),
                    query: createStrictObjectSchema({ orden: z.enum(['asc', 'desc']).optional() }),
                    body: createStrictObjectSchema({
                        nombre: createTextSchema({ max: 20 }),
                        correo: z.email(),
                        cantidad: z.number().int().min(1).max(100),
                        vehiculo: createStrictObjectSchema({ placa: createTextSchema({ max: 6 }) }).optional(),
                    }),
                }),
                (_req, res) => {
                    controlador();
                    res.status(201).json(getValidatedInput(res));
                },
            );
        },
    });
    return { app, controlador };
}

const VALIDO = { nombre: 'Yamaha', correo: 'ana@ejemplo.com', cantidad: 3 };

/**
 * Comprueba que una respuesta es un 400 `VALIDACION` con el formato uniforme y que el controlador
 * (la escritura) no se ejecutó.
 *
 * @param respuesta - Respuesta de Supertest.
 * @param controlador - Espía del controlador de la ruta.
 * @returns Los errores por campo de la respuesta.
 */
function expectRejected(respuesta: request.Response, controlador: ReturnType<typeof vi.fn>): { campo: string; mensaje: string }[] {
    expect(respuesta.status).toBe(400);
    expect(respuesta.body.codigo).toBe('VALIDACION');
    expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
    expect(controlador).not.toHaveBeenCalled();
    return respuesta.body.errores;
}

describe('validación de la entrada (HT-13)', () => {
    describe('un dato que incumple su regla se rechaza con 400 y no se guarda', () => {
        it('formato inválido aunque la web lo haya validado', async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').send({ ...VALIDO, correo: 'sin-arroba' });

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo: 'correo', mensaje: expect.any(String) }]);
        });

        it.each([
            { caso: 'número por debajo del rango', cuerpo: { ...VALIDO, cantidad: 0 }, campo: 'cantidad' },
            { caso: 'número por encima del rango', cuerpo: { ...VALIDO, cantidad: 101 }, campo: 'cantidad' },
            { caso: 'número no entero', cuerpo: { ...VALIDO, cantidad: 1.5 }, campo: 'cantidad' },
            { caso: 'texto más largo que su máximo', cuerpo: { ...VALIDO, nombre: 'x'.repeat(21) }, campo: 'nombre' },
            { caso: 'campo obligatorio ausente', cuerpo: { correo: VALIDO.correo, cantidad: 3 }, campo: 'nombre' },
            { caso: 'tipo equivocado', cuerpo: { ...VALIDO, cantidad: '3' }, campo: 'cantidad' },
        ])('rango, longitud o tipo: $caso', async ({ cuerpo, campo }) => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').send(cuerpo);

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo, mensaje: expect.any(String) }]);
        });

        it('los mensajes están en español', async () => {
            const { app } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').send({ ...VALIDO, cantidad: 0 });

            expect(JSON.stringify(respuesta.body)).not.toMatch(/Too small|Invalid input|expected/);
        });

        it('reúne los errores del cuerpo, la consulta y los parámetros', async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/abc?orden=sideways').send({ ...VALIDO, correo: 'x', cantidad: 0 });

            const campos = expectRejected(respuesta, controlador).map((error) => error.campo);
            expect(campos.sort()).toEqual(['cantidad', 'correo', 'id', 'orden']);
        });

        it('un JSON mal formado da 400 sobre el campo cuerpo', async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').set('Content-Type', 'application/json').send('{"nombre": ');

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo: 'cuerpo', mensaje: expect.any(String) }]);
        });

        it('un cuerpo ausente da 400 sobre el campo cuerpo', async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1');

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo: 'cuerpo', mensaje: expect.any(String) }]);
        });
    });

    describe('los campos que el usuario no puede cambiar se rechazan', () => {
        it.each(['estado', 'total'])('el campo protegido «%s» en el cuerpo', async (campo) => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').send({ ...VALIDO, [campo]: 'FINALIZADA' });

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo, mensaje: 'Campo no permitido.' }]);
        });

        it('un campo desconocido en un objeto anidado, con su ruta completa', async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app)
                .post('/api/v1/prueba/1')
                .send({ ...VALIDO, vehiculo: { placa: 'ABC123', total: 1 } });

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo: 'vehiculo.total', mensaje: 'Campo no permitido.' }]);
        });

        it('un campo desconocido en la consulta', async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1?estado=FINALIZADA').send(VALIDO);

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo: 'estado', mensaje: 'Campo no permitido.' }]);
        });

        it('solo campos permitidos y válidos: la operación recibe los valores validados', async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/15?orden=asc').send({ ...VALIDO, vehiculo: { placa: 'ABC123' } });

            expect(respuesta.status).toBe(201);
            expect(controlador).toHaveBeenCalledTimes(1);
            expect(respuesta.body).toEqual({
                params: { id: 15 },
                query: { orden: 'asc' },
                body: { ...VALIDO, vehiculo: { placa: 'ABC123' } },
            });
        });
    });

    describe('todo texto recibido se sanea', () => {
        it('recorta los espacios de los extremos', async () => {
            const { app } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').send({ ...VALIDO, nombre: '  Yamaha  ' });

            expect(respuesta.status).toBe(201);
            expect(respuesta.body.body.nombre).toBe('Yamaha');
        });

        it('compone la tilde escrita como carácter aparte', async () => {
            const { app } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').send({ ...VALIDO, nombre: 'café' });

            expect(respuesta.status).toBe(201);
            expect(respuesta.body.body.nombre).toBe('café');
        });

        it.each([
            { caso: 'un byte nulo', nombre: 'Ya\u0000maha' },
            { caso: 'un carácter de control', nombre: 'Ya\u0007maha' },
            { caso: 'un salto de línea en medio', nombre: 'Ya\nmaha' },
        ])('rechaza $caso en vez de quitarlo en silencio', async ({ nombre }) => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').send({ ...VALIDO, nombre });

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo: 'nombre', mensaje: 'No puede contener caracteres de control ni caracteres no válidos.' }]);
        });

        it('un campo obligatorio de solo espacios se trata como vacío', async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').send({ ...VALIDO, nombre: '   ' });

            expect(expectRejected(respuesta, controlador).map((error) => error.campo)).toEqual(['nombre']);
        });
    });

    describe('un identificador de la ruta es un entero positivo', () => {
        it('acepta el id y la operación recibe el número', async () => {
            const { app } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/15').send(VALIDO);

            expect(respuesta.status).toBe(201);
            expect(respuesta.body.params).toEqual({ id: 15 });
        });

        it.each(['abc', '0', '-3', '1.5', '007', '1e3', '9007199254740993', '99999999999999999999'])(
            'rechaza el id «%s» sobre el campo id',
            async (id) => {
                const { app, controlador } = buildApp();

                const respuesta = await request(app).post(`/api/v1/prueba/${id}`).send(VALIDO);

                expect(expectRejected(respuesta, controlador)).toEqual([{ campo: 'id', mensaje: 'Debe ser un número entero positivo.' }]);
            },
        );

        it('un parámetro mal codificado da 400 sobre parametros', async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/%E0%A4%A').send(VALIDO);

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo: 'parametros', mensaje: expect.any(String) }]);
        });
    });

    describe('un operador o una sentencia enviados como dato no alteran ninguna consulta', () => {
        it.each([
            { caso: '$ne', valor: { $ne: null } },
            { caso: '$gt', valor: { $gt: '' } },
            { caso: '$where', valor: { $where: 'sleep(1000)' } },
        ])('un objeto con $caso en un campo de texto', async ({ valor }) => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').send({ ...VALIDO, correo: valor });

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo: 'correo', mensaje: expect.any(String) }]);
        });

        it('un operador en lugar de un número', async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').send({ ...VALIDO, cantidad: { $gt: 0 } });

            expect(expectRejected(respuesta, controlador)).toEqual([{ campo: 'cantidad', mensaje: expect.any(String) }]);
        });

        it('un texto con una sentencia SQL llega como texto literal, sin ejecutarse nada', async () => {
            const { app } = buildApp();
            const sentencia = "'; DROP TABLE x; --";

            const respuesta = await request(app).post('/api/v1/prueba/1').send({ ...VALIDO, nombre: sentencia });

            expect(respuesta.status).toBe(201);
            expect(respuesta.body.body.nombre).toBe(sentencia);
        });
    });
});

/**
 * Serializador de Supertest que envía los bytes tal cual: sin él, un `Buffer` con `Content-Type` JSON se
 * convierte en `{"type":"Buffer","data":[...]}` y la prueba no ejercita lo que dice.
 *
 * @param bytes - Cuerpo que se envía.
 * @returns El mismo cuerpo, sin cambios.
 */
function enviarBytes(bytes: unknown): string {
    return bytes as string;
}

describe('el cuerpo se lee solo como JSON en UTF-8 (HT-13)', () => {
    const JSON_VALIDO = JSON.stringify(VALIDO);

    it.each(['text/plain', 'application/vnd.api+json', 'application/x-www-form-urlencoded', 'application/octet-stream', 'multipart/form-data; boundary=x'])(
        'un cuerpo de tipo %s da 415 TIPO_NO_SOPORTADO y no ejecuta el controlador',
        async (tipo) => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').set('Content-Type', tipo).send(JSON_VALIDO);

            expect(respuesta.status).toBe(415);
            expect(respuesta.body).toEqual({ codigo: 'TIPO_NO_SOPORTADO', mensaje: expect.any(String) });
            expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
            expect(controlador).not.toHaveBeenCalled();
        },
    );

    it.each(['utf-16le', 'utf-16', 'utf-32', 'iso-8859-1', 'windows-1252', 'inventado'])(
        'un juego de caracteres declarado «%s» da 415 y no ejecuta el controlador',
        async (charset) => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app)
                .post('/api/v1/prueba/1')
                .set('Content-Type', `application/json; charset=${charset}`)
                .send(JSON_VALIDO);

            expect(respuesta.status).toBe(415);
            expect(respuesta.body.codigo).toBe('TIPO_NO_SOPORTADO');
            expect(controlador).not.toHaveBeenCalled();
        },
    );

    it.each(['application/json', 'Application/JSON', 'application/json; charset=utf-8', 'application/json; charset=UTF-8', 'application/json; charset="utf-8"'])(
        'acepta el Content-Type «%s»',
        async (tipo) => {
            const { app } = buildApp();

            const respuesta = await request(app).post('/api/v1/prueba/1').set('Content-Type', tipo).send(JSON_VALIDO);

            expect(respuesta.status).toBe(201);
        },
    );

    it.each([
        ['UTF-8', Buffer.from([0xef, 0xbb, 0xbf])],
        ['UTF-16 little endian', Buffer.from([0xff, 0xfe])],
        ['UTF-16 big endian', Buffer.from([0xfe, 0xff])],
    ])('un cuerpo que empieza con la marca de orden de bytes (BOM) %s da 415', async (_nombre, bom) => {
        const { app, controlador } = buildApp();

        const respuesta = await request(app)
            .post('/api/v1/prueba/1')
            .set('Content-Type', 'application/json')
            .serialize(enviarBytes)
            .send(Buffer.concat([bom, Buffer.from(JSON_VALIDO)]) as unknown as string);

        expect(respuesta.status).toBe(415);
        expect(respuesta.body.codigo).toBe('TIPO_NO_SOPORTADO');
        expect(controlador).not.toHaveBeenCalled();
    });

    it('una petición sin cuerpo no se revisa: sigue dando 400 sobre cuerpo por faltar los datos, no 415', async () => {
        const { app } = buildApp();

        const respuesta = await request(app).post('/api/v1/prueba/1').set('Content-Type', 'text/plain');

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.errores).toEqual([{ campo: 'cuerpo', mensaje: expect.any(String) }]);
    });

    it.each([
        ['gzip', (texto: string) => gzipSync(texto)],
        ['br', (texto: string) => brotliCompressSync(texto)],
        ['deflate', (texto: string) => deflateSync(texto)],
    ])('un cuerpo %s válido se descomprime y se valida', async (codificacion, comprimir) => {
        const { app, controlador } = buildApp();

        const respuesta = await request(app)
            .post('/api/v1/prueba/1')
            .set('Content-Type', 'application/json')
            .set('Content-Encoding', codificacion)
            .serialize(enviarBytes)
            .send(comprimir(JSON_VALIDO) as unknown as string);

        expect(respuesta.status).toBe(201);
        expect(controlador).toHaveBeenCalledTimes(1);
    });

    it.each(['gzip', 'br', 'deflate'])(
        'un cuerpo %s corrupto da 400 VALIDACION sobre cuerpo, no 500, y no ejecuta el controlador',
        async (codificacion) => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app)
                .post('/api/v1/prueba/1')
                .set('Content-Type', 'application/json')
                .set('Content-Encoding', codificacion)
                .send(JSON_VALIDO); // texto plano declarado como comprimido

            expect(respuesta.status).toBe(400);
            expect(respuesta.body.codigo).toBe('VALIDACION');
            expect(respuesta.body.errores).toEqual([{ campo: 'cuerpo', mensaje: expect.any(String) }]);
            expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
            expect(controlador).not.toHaveBeenCalled();
        },
    );

    // zstd depende de la versión de Node (22.15+, 23.8+) y de body-parser: sin soporte da 415, no 400
    it.skipIf(!('zstdCompressSync' in zlib))(
        'un cuerpo zstd corrupto da 400 VALIDACION sobre cuerpo, no 500, y no ejecuta el controlador',
        async () => {
            const { app, controlador } = buildApp();

            const respuesta = await request(app)
                .post('/api/v1/prueba/1')
                .set('Content-Type', 'application/json')
                .set('Content-Encoding', 'zstd')
                .send(JSON_VALIDO); // texto plano declarado como comprimido

            expect(respuesta.status).toBe(400);
            expect(respuesta.body.codigo).toBe('VALIDACION');
            expect(respuesta.body.errores).toEqual([{ campo: 'cuerpo', mensaje: expect.any(String) }]);
            expect(controlador).not.toHaveBeenCalled();
        },
    );

    it('una codificación de contenido que la API no admite sigue dando 415', async () => {
        const { app } = buildApp();

        const respuesta = await request(app)
            .post('/api/v1/prueba/1')
            .set('Content-Type', 'application/json')
            .set('Content-Encoding', 'compress')
            .send(JSON_VALIDO);

        expect(respuesta.status).toBe(415);
        expect(respuesta.body.codigo).toBe('TIPO_NO_SOPORTADO');
    });

    it('fuera de /api no responde 415 en JSON: sigue el comportamiento por defecto de Express', async () => {
        const { app } = buildApp();

        const respuesta = await request(app).post('/otra-ruta').set('Content-Type', 'text/plain').send('hola');

        expect(respuesta.status).toBe(404);
        expect(respuesta.headers['content-type']).not.toMatch(/json/);
    });
});

describe('requireJsonContent', () => {
    /**
     * Ejecuta el middleware con una petición simulada.
     *
     * @param headers - Encabezados de la petición.
     * @returns El resultado: `siguio` si llamó a `next`, o el error que lanzó.
     */
    function run(headers: Record<string, string>): { siguio: boolean } {
        let siguio = false;
        requireJsonContent({ headers } as unknown as Request, {} as Response, () => {
            siguio = true;
        });
        return { siguio };
    }

    it('deja pasar una petición sin cuerpo, tenga o no Content-Type', () => {
        expect(run({}).siguio).toBe(true);
        expect(run({ 'content-length': '0' }).siguio).toBe(true);
        expect(run({ 'content-length': '0', 'content-type': 'text/plain' }).siguio).toBe(true);
    });

    it('deja pasar un cuerpo JSON con o sin charset UTF-8', () => {
        expect(run({ 'content-length': '10', 'content-type': 'application/json' }).siguio).toBe(true);
        expect(run({ 'transfer-encoding': 'chunked', 'content-type': 'application/json; charset=utf-8' }).siguio).toBe(true);
    });

    it.each<{ caso: string; headers: Record<string, string> }>([
        { caso: 'sin Content-Type', headers: { 'content-length': '5' } },
        { caso: 'con Content-Type vacío', headers: { 'content-length': '5', 'content-type': '' } },
        { caso: 'de otro tipo', headers: { 'content-length': '5', 'content-type': 'text/plain' } },
        { caso: 'enviado por partes y de otro tipo', headers: { 'transfer-encoding': 'chunked', 'content-type': 'text/html' } },
        { caso: 'con un tipo que solo contiene «json»', headers: { 'content-length': '5', 'content-type': 'application/jsonx' } },
        { caso: 'con otro juego de caracteres', headers: { 'content-length': '5', 'content-type': 'application/json; charset=utf-16le' } },
    ])('lanza 415 TIPO_NO_SOPORTADO ante un cuerpo $caso', ({ headers }) => {
        expect(() => run(headers)).toThrow(ApiError);
        expect(() => run(headers)).toThrow(expect.objectContaining({ codigo: 'TIPO_NO_SOPORTADO', estado: 415 }));
    });
});
