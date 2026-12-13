import { CODIGOS_ERROR, ESTADO_HTTP_POR_CODIGO, respuestaErrorSchema } from '@edwar-motos/shared';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createCapturedLogger } from '../../test-utils/log-capture.js';
import { ApiError } from '../api-error.js';
import { createErrorHandler, respondNotFound } from '../error-handler.js';

/**
 * Arma una aplicación mínima con las rutas de prueba, el 404 de `/api` y el manejador de errores.
 *
 * @param jsonLimit - Tamaño máximo del cuerpo que acepta `express.json`.
 * @returns La aplicación y el logger que captura lo que se escribe.
 */
function buildApp(jsonLimit = '100kb') {
    const captura = createCapturedLogger();
    const app = express();
    app.use(express.json({ limit: jsonLimit }));

    app.get('/api/validacion', () => {
        throw new ApiError('VALIDACION', 'Datos inválidos', [{ campo: 'placa', mensaje: 'Requerida' }]);
    });
    for (const codigo of CODIGOS_ERROR.filter((c) => c !== 'VALIDACION')) {
        app.get(`/api/error/${codigo}`, () => {
            throw new ApiError(codigo, `Mensaje de ${codigo}`);
        });
    }
    app.get('/api/asincrono', async () => {
        await Promise.resolve();
        throw new ApiError('CONFLICTO', 'Otra orden abierta');
    });
    app.get('/api/desconocido', () => {
        throw new Error('password authentication failed for user "edwar"');
    });
    app.get('/api/cuerpo-ilegible', () => {
        throw Object.assign(new Error('petición abortada'), { status: 400, type: 'request.aborted' });
    });
    app.get('/api/zlib/:codigo', (req) => {
        // Como el que deja el lector del cuerpo al fallar la descompresión: status 400 y el code de zlib, sin type
        throw Object.assign(new Error('incorrect header check'), { status: 400, code: req.params.codigo });
    });
    app.get('/api/zlib-sin-status', () => {
        throw Object.assign(new Error('incorrect header check'), { code: 'Z_DATA_ERROR' });
    });
    app.get('/api/status-413-sin-tipo', () => {
        throw Object.assign(new Error('otro 413'), { status: 413 });
    });
    app.get('/api/uri-error', () => {
        throw new URIError('URI malformada en el código de la aplicación');
    });
    app.get('/api/error-con-cabeceras', () => {
        throw Object.assign(new Error('fallo http'), {
            config: { headers: { Authorization: 'Bearer TOKEN-SECRETO' } },
        });
    });
    app.get('/api/no-serializable', () => {
        // Un bigint no se puede convertir a JSON: res.json lanza al serializar el cuerpo del error
        throw new ApiError('VALIDACION', 'Datos inválidos', [{ campo: 1n as unknown as string, mensaje: 'x' }]);
    });
    app.get('/api/lanza-null', () => {
        throw null; // eslint-disable-line @typescript-eslint/only-throw-error
    });
    app.get('/api/correo-repetido', () => {
        throw new Error('Key (correo)=(ana@ejemplo.com) already exists');
    });
    app.get('/api/texto-lanzado', () => {
        throw 'cadena suelta'; // eslint-disable-line @typescript-eslint/only-throw-error
    });
    app.get('/api/respuesta-iniciada', (_req, res) => {
        res.write('parcial');
        throw new Error('falló a mitad de la respuesta');
    });
    app.get('/api/parametro/:id', (req, res) => {
        res.json({ id: req.params.id });
    });
    app.get('/api/cliente-teapot', () => {
        throw Object.assign(new Error('detalle del cliente'), { status: 418 });
    });
    app.post('/api/cuerpo', (req, res) => {
        res.json({ recibido: req.body });
    });

    app.use('/api', respondNotFound);
    app.use(createErrorHandler(captura.logger));
    return { app, captura };
}

describe('createErrorHandler', () => {
    it('responde un ApiError de validación con su lista de errores', async () => {
        const { app } = buildApp();

        const respuesta = await request(app).get('/api/validacion');

        expect(respuesta.status).toBe(400);
        expect(respuesta.body).toEqual({
            codigo: 'VALIDACION',
            mensaje: 'Datos inválidos',
            errores: [{ campo: 'placa', mensaje: 'Requerida' }],
        });
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
    });

    it.each(CODIGOS_ERROR.filter((codigo) => codigo !== 'VALIDACION'))(
        'responde %s con su estado HTTP y sin lista de errores',
        async (codigo) => {
            const { app } = buildApp();

            const respuesta = await request(app).get(`/api/error/${codigo}`);

            expect(respuesta.status).toBe(ESTADO_HTTP_POR_CODIGO[codigo]);
            expect(respuesta.body).toEqual({ codigo, mensaje: `Mensaje de ${codigo}` });
            expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
        },
    );

    it('responde el ApiError que se lanza después de un await', async () => {
        const { app } = buildApp();

        const respuesta = await request(app).get('/api/asincrono');

        expect(respuesta.status).toBe(409);
        expect(respuesta.body).toEqual({ codigo: 'CONFLICTO', mensaje: 'Otra orden abierta' });
    });

    it('responde 500 genérico, sin el detalle, y deja el detalle en el registro', async () => {
        const { app, captura } = buildApp();

        const respuesta = await request(app).get('/api/desconocido');

        expect(respuesta.status).toBe(500);
        expect(respuesta.body).toEqual({
            codigo: 'ERROR_INTERNO',
            mensaje: 'Ocurrió un error interno. Inténtalo de nuevo.',
        });
        expect(respuesta.text).not.toContain('password');
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);

        const [linea] = captura.lineas;
        expect(linea).toMatchObject({ nivel: 'error', metodo: 'GET', ruta: '/api/desconocido', msg: 'error no previsto' });
        expect(JSON.stringify(linea?.err)).toContain('password authentication failed');
    });

    it('responde 500 aunque lo lanzado no sea un Error', async () => {
        const { app } = buildApp();

        const respuesta = await request(app).get('/api/texto-lanzado');

        expect(respuesta.status).toBe(500);
        expect(respuesta.body.codigo).toBe('ERROR_INTERNO');
        expect(respuesta.text).not.toContain('cadena suelta');
    });

    it('responde 400 VALIDACION sobre el campo cuerpo si el JSON está mal formado', async () => {
        const { app, captura } = buildApp();

        const respuesta = await request(app).post('/api/cuerpo').set('Content-Type', 'application/json').send('{"placa": ');

        expect(respuesta.status).toBe(400);
        expect(respuesta.body).toEqual({
            codigo: 'VALIDACION',
            mensaje: 'Los datos enviados no son válidos.',
            errores: [{ campo: 'cuerpo', mensaje: 'El cuerpo de la petición no es un JSON válido.' }],
        });
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
        expect(captura.lineas).toEqual([]); // un error del cliente no es un error del servidor
    });

    it('responde 413 CUERPO_DEMASIADO_GRANDE, sin lista de errores, si el cuerpo supera el límite', async () => {
        const { app, captura } = buildApp('10b');

        const respuesta = await request(app).post('/api/cuerpo').send({ nombre: 'un texto bastante más largo que diez bytes' });

        expect(respuesta.status).toBe(413);
        expect(respuesta.body).toEqual({
            codigo: 'CUERPO_DEMASIADO_GRANDE',
            mensaje: 'El cuerpo de la petición es demasiado grande.',
        });
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
        expect(captura.lineas).toEqual([]); // es un error del cliente
    });

    it.each([
        { caso: 'una codificación', cabeceras: { 'Content-Type': 'application/json', 'Content-Encoding': 'inexistente' } },
        { caso: 'un juego de caracteres', cabeceras: { 'Content-Type': 'application/json; charset=inexistente' } },
    ])('responde 415 TIPO_NO_SOPORTADO si el cuerpo usa $caso no admitido', async ({ cabeceras }) => {
        const { app, captura } = buildApp();

        const respuesta = await request(app).post('/api/cuerpo').set(cabeceras).send('{}');

        expect(respuesta.status).toBe(415);
        expect(respuesta.body).toEqual({
            codigo: 'TIPO_NO_SOPORTADO',
            mensaje: 'La codificación o el formato del cuerpo de la petición no es compatible.',
        });
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
        expect(captura.lineas).toEqual([]);
    });

    it('responde 400 con el mensaje genérico ante otro fallo 4xx de lectura del cuerpo', async () => {
        const { app } = buildApp();

        const respuesta = await request(app).get('/api/cuerpo-ilegible');

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.errores).toEqual([
            { campo: 'cuerpo', mensaje: 'No se pudo leer el cuerpo de la petición.' },
        ]);
    });

    it('no usa 413 ni 415 para un error con ese status que no trae el tipo de un fallo de lectura del cuerpo', async () => {
        const { app } = buildApp();

        const respuesta = await request(app).get('/api/status-413-sin-tipo');

        expect(respuesta.status).toBe(500);
        expect(respuesta.body.codigo).toBe('ERROR_INTERNO');
    });

    it.each(['Z_DATA_ERROR', 'Z_BUF_ERROR', 'ERR__ERROR_FORMAT_PADDING_2', 'ERR_BROTLI_INVALID_PARAM', 'ZSTD_error_prefix_unknown'])(
        'responde 400 VALIDACION sobre cuerpo si el cuerpo comprimido no se puede descomprimir (%s)',
        async (codigo) => {
            const { app, captura } = buildApp();

            const respuesta = await request(app).get(`/api/zlib/${codigo}`);

            expect(respuesta.status).toBe(400);
            expect(respuesta.body).toEqual({
                codigo: 'VALIDACION',
                mensaje: 'Los datos enviados no son válidos.',
                errores: [{ campo: 'cuerpo', mensaje: 'No se pudo leer el cuerpo de la petición.' }],
            });
            expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
            expect(captura.lineas).toEqual([]); // es un error del cliente, no del servidor
        },
    );

    it('trata como 500 un error de zlib que no trae status 400, o un code ajeno a zlib con status 400', async () => {
        const { app } = buildApp();

        const sinStatus = await request(app).get('/api/zlib-sin-status');
        const codeAjeno = await request(app).get('/api/zlib/ECONNRESET');

        expect(sinStatus.status).toBe(500);
        expect(codeAjeno.status).toBe(500);
        expect(codeAjeno.body.codigo).toBe('ERROR_INTERNO');
    });

    it('responde 400 VALIDACION sobre parametros si un parámetro de la ruta está mal codificado', async () => {
        const { app, captura } = buildApp();

        const respuesta = await request(app).get('/api/parametro/%E0%A4%A');

        expect(respuesta.status).toBe(400);
        expect(respuesta.body).toEqual({
            codigo: 'VALIDACION',
            mensaje: 'Los datos enviados no son válidos.',
            errores: [{ campo: 'parametros', mensaje: 'Un parámetro de la ruta no tiene un formato válido.' }],
        });
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
        expect(captura.lineas).toEqual([]); // es un error del cliente, no del servidor
    });

    it('trata como 500 un error propio con status 4xx que no es de lectura de la petición', async () => {
        const { app, captura } = buildApp();

        const respuesta = await request(app).get('/api/cliente-teapot');

        expect(respuesta.status).toBe(500);
        expect(respuesta.body.codigo).toBe('ERROR_INTERNO');
        expect(respuesta.text).not.toContain('detalle del cliente');
        expect(captura.lineas[0]).toMatchObject({ nivel: 'error', msg: 'error no previsto' });
    });

    it('trata como 500 un URIError lanzado por el código de la aplicación, que no trae status 400', async () => {
        const { app } = buildApp();

        const respuesta = await request(app).get('/api/uri-error');

        expect(respuesta.status).toBe(500);
        expect(respuesta.body.codigo).toBe('ERROR_INTERNO');
    });

    it('no escribe en el registro las propiedades del error, como las cabeceras de autorización', async () => {
        const { app, captura } = buildApp();

        await request(app).get('/api/error-con-cabeceras');

        expect(captura.texto).not.toContain('TOKEN-SECRETO');
        expect(captura.lineas[0]?.err).toMatchObject({ type: 'Error', message: 'fallo http' });
    });

    it('responde un 500 JSON fijo, y no el HTML de Express, si el cuerpo del error no se puede serializar', async () => {
        const { app, captura } = buildApp();

        const respuesta = await request(app).get('/api/no-serializable');

        expect(respuesta.status).toBe(500);
        expect(respuesta.headers['content-type']).toMatch(/json/);
        expect(respuesta.body).toEqual({
            codigo: 'ERROR_INTERNO',
            mensaje: 'Ocurrió un error interno. Inténtalo de nuevo.',
        });
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
        expect(captura.lineas).toHaveLength(1);
        expect(captura.lineas[0]).toMatchObject({ nivel: 'error', msg: 'no se pudo serializar la respuesta de error' });
    });

    it('no confunde un throw null con "sin error": la ruta se responde con el 404 de Express', async () => {
        // Comportamiento conocido de Express 5: next(null) equivale a continuar sin error
        const { app } = buildApp();

        const respuesta = await request(app).get('/api/lanza-null');

        expect(respuesta.status).toBe(404);
    });

    it('registra con su detalle un ApiError ERROR_INTERNO, aunque lo responda con su mensaje', async () => {
        const { app, captura } = buildApp();

        const respuesta = await request(app).get('/api/error/ERROR_INTERNO');

        expect(respuesta.status).toBe(500);
        expect(respuesta.body).toEqual({ codigo: 'ERROR_INTERNO', mensaje: 'Mensaje de ERROR_INTERNO' });
        expect(captura.lineas).toHaveLength(1);
        expect(captura.lineas[0]).toMatchObject({
            nivel: 'error',
            msg: 'error interno previsto',
            ruta: '/api/error/ERROR_INTERNO',
        });
    });

    it('no registra los errores del cliente (4xx) como errores del servidor', async () => {
        const { app, captura } = buildApp();

        await request(app).get('/api/validacion');
        await request(app).get('/api/error/CONFLICTO');

        expect(captura.lineas).toEqual([]);
    });

    it('conserva el mensaje completo del error en el registro, a propósito, para poder diagnosticar', async () => {
        const { app, captura } = buildApp();

        await request(app).get('/api/correo-repetido');

        expect(captura.texto).toContain('ana@ejemplo.com');
    });

    it('registra el error y no intenta responder otra vez si la respuesta ya empezó a enviarse', async () => {
        const { app, captura } = buildApp();

        // El manejador por defecto de Express corta la conexión: el cliente ve la respuesta truncada
        await request(app)
            .get('/api/respuesta-iniciada')
            .then(
                (respuesta) => expect(respuesta.body).not.toHaveProperty('codigo'),
                (error: unknown) => expect(error).toBeDefined(),
            );

        expect(captura.lineas).toHaveLength(1);
        expect(captura.lineas[0]).toMatchObject({
            nivel: 'error',
            msg: 'error con la respuesta ya iniciada',
            ruta: '/api/respuesta-iniciada',
        });
    });
});

describe('respondNotFound', () => {
    it.each(['/api', '/api/no-existe', '/api/v1/no-existe'])('responde 404 JSON en %s', async (ruta) => {
        const { app } = buildApp();

        const respuesta = await request(app).get(ruta);

        expect(respuesta.status).toBe(404);
        expect(respuesta.headers['content-type']).toMatch(/json/);
        expect(respuesta.body).toEqual({ codigo: 'NO_ENCONTRADO', mensaje: 'La ruta solicitada no existe.' });
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
    });

    it('responde 404 JSON ante un método no admitido en una ruta que solo existe con otro método', async () => {
        const { app } = buildApp();

        const respuesta = await request(app).delete('/api/validacion');

        expect(respuesta.status).toBe(404);
        expect(respuesta.body.codigo).toBe('NO_ENCONTRADO');
    });

    it.each(['/apix', '/otra-cosa'])('no responde en JSON fuera de /api (%s)', async (ruta) => {
        const { app } = buildApp();

        const respuesta = await request(app).get(ruta);

        expect(respuesta.status).toBe(404);
        expect(respuesta.headers['content-type']).not.toMatch(/json/);
    });
});
