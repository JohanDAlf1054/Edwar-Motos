import { respuestaErrorSchema, createStrictObjectSchema } from '@edwar-motos/shared';
import express from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError } from '../../errors/api-error.js';
import { createErrorHandler } from '../../errors/error-handler.js';
import { createCapturedLogger } from '../../test-utils/log-capture.js';
import {
    getValidatedInput,
    MAX_ERRORES_VALIDACION,
    MAX_LARGO_CAMPO,
    validateRequest,
    type RequestSchemas,
} from '../validate.js';

beforeAll(() => {
    z.config(z.locales.es());
});

/**
 * Arma una aplicación mínima con una ruta `POST /clientes/:id` que valida con los esquemas dados
 * y responde lo validado, más el manejador de errores.
 *
 * @param esquemas - Esquemas de la ruta.
 * @returns La aplicación.
 */
function buildApp(esquemas: RequestSchemas) {
    const app = express();
    app.use(express.json());
    app.post('/clientes/:id', validateRequest(esquemas), (_req, res) => {
        res.json(getValidatedInput(res));
    });
    app.post('/sin-validar', (_req, res) => {
        res.json(getValidatedInput(res));
    });
    app.use(createErrorHandler(createCapturedLogger().logger));
    return app;
}

describe('validateRequest', () => {
    it('deja lo validado, con coerciones, y continúa', async () => {
        const app = buildApp({
            body: z.strictObject({ nombre: z.string() }),
            query: z.strictObject({ pagina: z.coerce.number().int().positive() }),
            params: z.strictObject({ id: z.coerce.number().int().positive() }),
        });

        const respuesta = await request(app).post('/clientes/7?pagina=2').send({ nombre: 'Ana' });

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual({ body: { nombre: 'Ana' }, query: { pagina: 2 }, params: { id: 7 } });
    });

    it('solo valida y guarda las partes que tienen esquema', async () => {
        const app = buildApp({ params: z.strictObject({ id: z.coerce.number() }) });

        const respuesta = await request(app).post('/clientes/7').send('esto no se valida');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual({ params: { id: 7 } });
    });

    it('responde 400 con un error por campo, con el formato uniforme y en español', async () => {
        const app = buildApp({ body: z.strictObject({ nombre: z.string(), placa: z.string().min(5) }) });

        const respuesta = await request(app).post('/clientes/1').send({ nombre: 12, placa: 'AB' });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.codigo).toBe('VALIDACION');
        expect(respuesta.body.errores).toHaveLength(2);
        expect(respuesta.body.errores.map((e: { campo: string }) => e.campo)).toEqual(['nombre', 'placa']);
        expect(JSON.stringify(respuesta.body)).not.toMatch(/Invalid|expected|Too small/);
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
    });

    it('reúne los errores del cuerpo, la consulta y los parámetros en una sola respuesta', async () => {
        const app = buildApp({
            body: z.strictObject({ nombre: z.string() }),
            query: z.strictObject({ pagina: z.coerce.number().int().positive() }),
            params: z.strictObject({ id: z.coerce.number().int().min(100) }),
        });

        const respuesta = await request(app).post('/clientes/7?pagina=abc').send({});

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.errores.map((e: { campo: string }) => e.campo)).toEqual(['nombre', 'pagina', 'id']);
    });

    it('nombra los campos anidados y los de arreglos con la ruta separada por puntos', async () => {
        const app = buildApp({
            body: z.strictObject({
                vehiculo: z.object({ placa: z.string() }),
                procedimientos: z.array(z.object({ id: z.number() })),
            }),
        });

        const respuesta = await request(app)
            .post('/clientes/1')
            .send({ vehiculo: { placa: 5 }, procedimientos: [{ id: 1 }, { id: 'x' }] });

        expect(respuesta.body.errores.map((e: { campo: string }) => e.campo)).toEqual(['vehiculo.placa', 'procedimientos.1.id']);
    });

    it('usa cuerpo cuando el problema es del cuerpo entero, como cuando no se envía nada', async () => {
        const app = buildApp({ body: z.strictObject({ nombre: z.string() }) });

        const respuesta = await request(app).post('/clientes/1');

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.errores).toEqual([{ campo: 'cuerpo', mensaje: expect.any(String) }]);
    });

    it('usa consulta y parametros cuando el problema es de toda la parte', async () => {
        const app = buildApp({ query: z.string(), params: z.string() });

        const respuesta = await request(app).post('/clientes/1');

        expect(respuesta.body.errores.map((e: { campo: string }) => e.campo)).toEqual(['consulta', 'parametros']);
    });

    it('genera un error por cada clave desconocida de un esquema estricto', async () => {
        const app = buildApp({ body: z.strictObject({ nombre: z.string() }) });

        const respuesta = await request(app).post('/clientes/1').send({ nombre: 'Ana', rol: 'ADMIN', activo: true });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.errores.map((e: { campo: string }) => e.campo)).toEqual(['rol', 'activo']);
    });

    it('no repite por clave el mensaje de Zod, que lista todas las claves: usa uno fijo', async () => {
        const app = buildApp({ body: z.strictObject({ nombre: z.string() }) });

        const respuesta = await request(app).post('/clientes/1').send({ nombre: 'Ana', rol: 'ADMIN', activo: true });

        expect(respuesta.body.errores).toEqual([
            { campo: 'rol', mensaje: 'Campo no permitido.' },
            { campo: 'activo', mensaje: 'Campo no permitido.' },
        ]);
    });

    it('acota la respuesta ante miles de claves desconocidas: responde JSON uniforme y pequeño', async () => {
        const app = buildApp({ body: z.strictObject({ nombre: z.string() }) });
        const cuerpo: Record<string, unknown> = { nombre: 'Ana' };
        for (let i = 0; i < 5000; i++) {
            cuerpo[`clave${i}`] = 1;
        }

        const respuesta = await request(app).post('/clientes/1').send(cuerpo);

        expect(respuesta.status).toBe(400);
        expect(respuesta.headers['content-type']).toMatch(/json/);
        expect(respuesta.body.errores).toHaveLength(MAX_ERRORES_VALIDACION);
        expect(respuesta.text.length).toBeLessThan(10_000);
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
    });

    it('devuelve como máximo MAX_ERRORES_VALIDACION errores, también si son de campos válidos en la ruta', async () => {
        const app = buildApp({ body: z.strictObject({ ids: z.array(z.number()) }) });

        const respuesta = await request(app)
            .post('/clientes/1')
            .send({ ids: Array.from({ length: MAX_ERRORES_VALIDACION + 30 }, () => 'x') });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.errores).toHaveLength(MAX_ERRORES_VALIDACION);
        expect(respuesta.body.errores[0].campo).toBe('ids.0');
    });

    it.each([
        { caso: 'vacía', clave: '' },
        { caso: 'de espacios', clave: '   ' },
        { caso: 'de ancho cero', clave: '​' },
    ])('usa cuerpo como campo si la clave desconocida es $caso, para cumplir el formato de error', async ({ clave }) => {
        const app = buildApp({ body: z.strictObject({ nombre: z.string() }) });

        const respuesta = await request(app).post('/clientes/1').send({ nombre: 'Ana', [clave]: 1 });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.errores).toEqual([{ campo: 'cuerpo', mensaje: 'Campo no permitido.' }]);
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
    });

    it('recorta a MAX_LARGO_CAMPO caracteres el nombre de un campo enviado por quien llama', async () => {
        const app = buildApp({ body: z.strictObject({ nombre: z.string() }) });

        const respuesta = await request(app)
            .post('/clientes/1')
            .send({ nombre: 'Ana', ['k'.repeat(5000)]: 1 });

        expect(respuesta.body.errores[0].campo).toBe('k'.repeat(MAX_LARGO_CAMPO));
    });

    it('al recortar el campo no parte un carácter fuera del plano básico: cuenta puntos de código', async () => {
        const app = buildApp({ body: z.strictObject({ nombre: z.string() }) });
        const justo = 'k'.repeat(MAX_LARGO_CAMPO - 1) + '😀';
        const largo = 'k'.repeat(MAX_LARGO_CAMPO - 1) + '😀😀';

        const conEmojiAlFinal = await request(app).post('/clientes/1').send({ nombre: 'Ana', [justo]: 1 });
        const conSobrante = await request(app).post('/clientes/1').send({ nombre: 'Ana', [largo]: 1 });

        expect(conEmojiAlFinal.body.errores[0].campo).toBe(justo);
        expect(conSobrante.body.errores[0].campo).toBe(justo);
        expect(conSobrante.body.errores[0].campo.isWellFormed()).toBe(true);
    });

    it('cambia un mensaje en blanco por uno genérico para cumplir el formato de error', async () => {
        const app = buildApp({ body: z.strictObject({ nombre: z.string().refine(() => false, { error: '   ' }) }) });

        const respuesta = await request(app).post('/clientes/1').send({ nombre: 'Ana' });

        expect(respuesta.body.errores).toEqual([{ campo: 'nombre', mensaje: 'Valor no válido.' }]);
        expect(respuestaErrorSchema.safeParse(respuesta.body).success).toBe(true);
    });

    it('respeta los mensajes propios de cada esquema', async () => {
        const app = buildApp({ body: z.strictObject({ placa: z.string({ error: 'La placa es obligatoria.' }) }) });

        const respuesta = await request(app).post('/clientes/1').send({});

        expect(respuesta.body.errores).toEqual([{ campo: 'placa', mensaje: 'La placa es obligatoria.' }]);
    });

    it('admite refinamientos asíncronos', async () => {
        const app = buildApp({
            body: z.strictObject({
                nombre: z.string().refine(async (valor) => valor !== 'repetido', { error: 'El nombre ya existe.' }),
            }),
        });

        const rechazada = await request(app).post('/clientes/1').send({ nombre: 'repetido' });
        const aceptada = await request(app).post('/clientes/1').send({ nombre: 'nuevo' });

        expect(rechazada.status).toBe(400);
        expect(rechazada.body.errores).toEqual([{ campo: 'nombre', mensaje: 'El nombre ya existe.' }]);
        expect(aceptada.status).toBe(200);
    });

    it('lanza un ApiError VALIDACION al usarlo directamente', async () => {
        const middleware = validateRequest({ body: z.strictObject({ nombre: z.string() }) });
        const req = { body: {} } as express.Request;
        const res = { locals: {} } as express.Response;

        await expect(middleware(req, res, () => undefined)).rejects.toBeInstanceOf(ApiError);
    });
});

describe('validateRequest: esquemas de objeto estrictos', () => {
    it('acepta un objeto estricto, también con un refinamiento, y el atajo createStrictObjectSchema', () => {
        expect(() => validateRequest({ body: z.strictObject({ nombre: z.string() }) })).not.toThrow();
        expect(() =>
            validateRequest({ body: z.strictObject({ a: z.string() }).refine(() => true) }),
        ).not.toThrow();
        expect(() => validateRequest({ body: createStrictObjectSchema({ nombre: z.string() }) })).not.toThrow();
    });

    it.each([
        { parte: 'body', nombre: 'cuerpo' },
        { parte: 'query', nombre: 'consulta' },
        { parte: 'params', nombre: 'parametros' },
    ] as const)('lanza un error que nombra «$nombre» si su objeto descarta los campos desconocidos', ({ parte, nombre }) => {
        expect(() => validateRequest({ [parte]: z.object({ nombre: z.string() }) })).toThrow(
            new RegExp(`«${nombre}».*createStrictObjectSchema`),
        );
    });

    it('lanza también con un objeto que deja pasar los campos desconocidos o los valida con un catchall', () => {
        expect(() => validateRequest({ body: z.looseObject({ nombre: z.string() }) })).toThrow(/cuerpo/);
        expect(() => validateRequest({ body: z.object({ nombre: z.string() }).catchall(z.string()) })).toThrow(/cuerpo/);
    });

    it('lanza con un objeto no estricto aunque lleve un refinamiento', () => {
        expect(() => validateRequest({ body: z.object({ a: z.string() }).refine(() => true) })).toThrow(/cuerpo/);
    });

    it('lanza si una sola de las partes no es estricta', () => {
        expect(() =>
            validateRequest({ body: z.strictObject({ a: z.string() }), query: z.object({ b: z.string() }) }),
        ).toThrow(/consulta/);
    });

    it('no revisa los esquemas que no son un objeto', () => {
        expect(() => validateRequest({ body: z.array(z.string()), query: z.string(), params: z.number() })).not.toThrow();
    });

    it('atraviesa .optional(), .nullable() y .default(): acepta el objeto estricto y rechaza el que no lo es', () => {
        const estricto = z.strictObject({ a: z.string() });
        const suelto = z.object({ a: z.string() });

        expect(() => validateRequest({ body: estricto.optional() })).not.toThrow();
        expect(() => validateRequest({ body: estricto.nullable() })).not.toThrow();
        expect(() => validateRequest({ body: estricto.default({ a: 'x' }) })).not.toThrow();
        expect(() => validateRequest({ body: estricto.optional().nullable() })).not.toThrow();
        expect(() => validateRequest({ body: suelto.optional() })).toThrow(/cuerpo/);
        expect(() => validateRequest({ query: suelto.nullable() })).toThrow(/consulta/);
        expect(() => validateRequest({ params: suelto.default({ a: 'x' }) })).toThrow(/parametros/);
        expect(() => validateRequest({ body: suelto.optional().nullable() })).toThrow(/cuerpo/);
    });

    it('decide por el tipo que declara el esquema, no por instanceof: una copia de Zod distinta también se revisa', () => {
        const deOtraCopia = { _zod: { def: { type: 'object', catchall: undefined } } } as unknown as z.ZodType;
        const estrictoDeOtraCopia = { _zod: { def: { type: 'object', catchall: { _zod: { def: { type: 'never' } } } } } } as unknown as z.ZodType;

        expect(() => validateRequest({ body: deOtraCopia })).toThrow(/cuerpo/);
        expect(() => validateRequest({ body: estrictoDeOtraCopia })).not.toThrow();
    });

    it.each([
        ['readonly', (esquema: z.ZodType) => esquema.readonly()],
        ['prefault', (esquema: z.ZodType) => esquema.prefault({ a: 'x' })],
        ['optional().nonoptional()', (esquema: z.ZodType) => esquema.optional().nonoptional()],
        ['z.lazy', (esquema: z.ZodType) => z.lazy(() => esquema)],
        ['readonly().optional().nullable()', (esquema: z.ZodType) => esquema.readonly().optional().nullable()],
    ])('atraviesa %s: acepta el objeto estricto y rechaza el que no lo es', (_nombre, envolver) => {
        const estricto = z.strictObject({ a: z.string() });
        const suelto = z.object({ a: z.string() });
        const holgado = z.looseObject({ a: z.string() });

        expect(() => validateRequest({ body: envolver(estricto) })).not.toThrow();
        expect(() => validateRequest({ body: envolver(suelto) })).toThrow(/cuerpo.*ignora los campos desconocidos/);
        expect(() => validateRequest({ query: envolver(holgado) })).toThrow(/consulta.*ignora los campos desconocidos/);
    });

    it('lanza ante .catch(), que da por válido un dato inválido, sea o no estricto el objeto o sea o no un objeto', () => {
        const estricto = z.strictObject({ a: z.string() });

        expect(() => validateRequest({ body: estricto.catch({ a: '' }) })).toThrow(/cuerpo.*\.catch\(\)/);
        expect(() => validateRequest({ body: estricto.optional().catch(undefined) })).toThrow(/\.catch\(\)/);
        expect(() => validateRequest({ params: z.string().catch('') })).toThrow(/parametros.*\.catch\(\)/);
        expect(() => validateRequest({ query: z.object({ a: z.string() }).readonly().catch({ a: '' }) })).toThrow(/\.catch\(\)/);
    });

    it('un esquema recursivo con z.lazy no deja colgada la guarda', () => {
        const recursivo: z.ZodType = z.lazy(() => recursivo);

        expect(() => validateRequest({ body: recursivo })).not.toThrow();
    });

    it('no revisa los objetos de una unión ni de un pipe: es un límite conocido de la guarda', () => {
        const suelto = z.object({ a: z.string() });

        expect(() => validateRequest({ body: z.union([suelto, z.null()]) })).not.toThrow();
        expect(() => validateRequest({ body: suelto.pipe(z.object({ a: z.string() })) })).not.toThrow();
    });

    it('no revisa los objetos anidados: es un límite conocido de la guarda', () => {
        expect(() => validateRequest({ body: z.strictObject({ vehiculo: z.object({ placa: z.string() }) }) })).not.toThrow();
    });

    it('no pasa por alto el detalle interno de Zod en el que se apoya la guarda', () => {
        // Si una versión nueva de Zod cambia dónde guarda el catchall, esta prueba falla antes que la guarda
        expect(z.strictObject({})._zod.def.catchall?._zod.def.type).toBe('never');
        expect(z.object({})._zod.def.catchall).toBeUndefined();
    });
});

describe('getValidatedInput', () => {
    it('lanza un error de programación si la ruta no pasó por validateRequest', async () => {
        const app = buildApp({});

        const respuesta = await request(app).post('/sin-validar');

        expect(respuesta.status).toBe(500);
        expect(respuesta.body.codigo).toBe('ERROR_INTERNO');
    });

    it('con esquemas vacíos deja un objeto vacío', async () => {
        const app = buildApp({});

        const respuesta = await request(app).post('/clientes/1');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual({});
    });
});
