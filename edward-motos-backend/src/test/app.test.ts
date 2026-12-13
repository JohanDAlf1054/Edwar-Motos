import { healthReportSchema } from '@edwar-motos/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError } from '../errors/api-error.js';
import { getValidatedInput, validateRequest } from '../http/validate.js';
import { createCapturedLogger } from '../test-utils/log-capture.js';
import { dropTestDatabase, openTestDatabase } from '../test-utils/mongo.js';
import { setPostgresTestUrl } from '../test-utils/postgres.js';

let createApp: typeof import('../app.js').createApp;

beforeAll(async () => {
    setPostgresTestUrl();
    await openTestDatabase();
    // Importación diferida: env.ts valida las variables al evaluarse
    ({ createApp } = await import('../app.js'));
});

afterAll(async () => {
    const { disconnectPrisma } = await import('../db/prisma.js');
    await disconnectPrisma();
    await dropTestDatabase();
});

afterEach(() => {
    vi.restoreAllMocks();
});

/**
 * Comprobación que siempre responde.
 *
 * @returns Una promesa resuelta.
 */
async function succeed(): Promise<void> {}

/**
 * Comprobación que siempre falla, con un detalle que no debe llegar a la respuesta.
 *
 * @returns Una promesa rechazada.
 * @throws {Error} Siempre.
 */
async function fail(): Promise<void> {
    throw new Error('password authentication failed for user "edwar"');
}

describe('GET /api/health', () => {
    it('responde 200 con PostgreSQL y MongoDB reales funcionando', async () => {
        const respuesta = await request(createApp()).get('/api/health');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual({ estado: 'ok', servicios: { postgresql: 'ok', mongodb: 'ok' } });
        // El cuerpo cumple el contrato que la web valida con el mismo esquema
        expect(healthReportSchema.safeParse(respuesta.body).success).toBe(true);
    });

    it.each([
        { caso: 'PostgreSQL', postgresql: fail, mongodb: succeed, servicios: { postgresql: 'error', mongodb: 'ok' } },
        { caso: 'MongoDB', postgresql: succeed, mongodb: fail, servicios: { postgresql: 'ok', mongodb: 'error' } },
        { caso: 'los dos', postgresql: fail, mongodb: fail, servicios: { postgresql: 'error', mongodb: 'error' } },
    ])('responde 503 sin el detalle del error si falla $caso', async ({ postgresql, mongodb, servicios }) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});

        const respuesta = await request(createApp({ healthChecks: { postgresql, mongodb } })).get('/api/health');

        expect(respuesta.status).toBe(503);
        expect(respuesta.body).toEqual({ estado: 'error', servicios });
        expect(healthReportSchema.safeParse(respuesta.body).success).toBe(true);
        expect(respuesta.text).not.toContain('password');
    });

    it('responde 503 si la conexión real con MongoDB está cerrada', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { default: mongoose } = await import('mongoose');
        const { connectMongo, disconnectMongo } = await import('../db/mongo.js');
        const { name } = mongoose.connection;
        await disconnectMongo();

        try {
            const respuesta = await request(createApp()).get('/api/health');

            expect(respuesta.status).toBe(503);
            expect(respuesta.body).toEqual({ estado: 'error', servicios: { postgresql: 'ok', mongodb: 'error' } });
        } finally {
            await connectMongo({ dbName: name });
        }
    });
});

describe('createApp', () => {
    it('serializa los bigint de res.json como números', async () => {
        const app = createApp({
            extraPublicRoutes: (router) => {
                router.get('/prueba', (_req, res) => {
                    res.json({ id: 7n, clienteId: 12n });
                });
            },
        });

        const respuesta = await request(app).get('/api/v1/prueba');

        expect(respuesta.status).toBe(200);
        expect(respuesta.text).toBe('{"id":7,"clienteId":12}');
    });

    it('responde 500 en lugar de enviar un id redondeado si un bigint no cabe en number', async () => {
        const { logger } = createCapturedLogger();
        const app = createApp({
            logger,
            extraPublicRoutes: (router) => {
                router.get('/prueba', (_req, res) => {
                    res.json({ id: BigInt(Number.MAX_SAFE_INTEGER) + 1n });
                });
            },
        });

        const respuesta = await request(app).get('/api/v1/prueba');

        expect(respuesta.status).toBe(500);
        expect(respuesta.body.codigo).toBe('ERROR_INTERNO');
    });

    it('responde 404 JSON en las rutas de /api que no existen, sin pedir token', async () => {
        const app = createApp({ logger: createCapturedLogger().logger });

        const respuesta = await request(app).get('/api/no-existe');

        expect(respuesta.status).toBe(404);
        expect(respuesta.body).toEqual({ codigo: 'NO_ENCONTRADO', mensaje: 'La ruta solicitada no existe.' });
    });

    it('responde 401 y no 404 en las rutas de /api/v1 que no existen si no hay token, para no revelar qué rutas hay', async () => {
        const app = createApp({ logger: createCapturedLogger().logger });

        for (const ruta of ['/api/v1', '/api/v1/no-existe']) {
            const respuesta = await request(app).get(ruta);

            expect(respuesta.status, ruta).toBe(401);
            expect(respuesta.body, ruta).toEqual({
                codigo: 'NO_AUTENTICADO',
                mensaje: 'Se requiere autenticación.',
            });
        }
    });

    it('monta las rutas de dominio bajo /api/v1 y no en la raíz de /api', async () => {
        const app = createApp({
            logger: createCapturedLogger().logger,
            extraPublicRoutes: (router) => {
                router.get('/prueba', (_req, res) => {
                    res.json({ ok: true });
                });
            },
        });

        expect((await request(app).get('/api/v1/prueba')).status).toBe(200);
        expect((await request(app).get('/api/prueba')).status).toBe(404);
    });

    it('responde con el formato uniforme un ApiError lanzado por una ruta', async () => {
        const app = createApp({
            logger: createCapturedLogger().logger,
            extraPublicRoutes: (router) => {
                router.get('/conflicto', () => {
                    throw new ApiError('CONFLICTO', 'Ya existe una orden abierta para el vehículo.');
                });
            },
        });

        const respuesta = await request(app).get('/api/v1/conflicto');

        expect(respuesta.status).toBe(409);
        expect(respuesta.body).toEqual({ codigo: 'CONFLICTO', mensaje: 'Ya existe una orden abierta para el vehículo.' });
    });

    it('valida con validateRequest y responde los errores en español bajo cada campo', async () => {
        const app = createApp({
            logger: createCapturedLogger().logger,
            extraPublicRoutes: (router) => {
                router.post('/clientes', validateRequest({ body: z.strictObject({ nombre: z.string() }) }), (_req, res) => {
                    res.status(201).json(getValidatedInput(res));
                });
            },
        });

        const mala = await request(app).post('/api/v1/clientes').send({ nombre: 5 });
        const buena = await request(app).post('/api/v1/clientes').send({ nombre: 'Ana' });

        expect(mala.status).toBe(400);
        expect(mala.body.codigo).toBe('VALIDACION');
        expect(mala.body.errores).toEqual([{ campo: 'nombre', mensaje: expect.stringMatching(/entrada inválida|esperaba/i) }]);
        expect(buena.status).toBe(201);
        expect(buena.body).toEqual({ body: { nombre: 'Ana' } });
    });

    it('responde 400 y no 500 si un parámetro de una ruta de /api/v1 viene mal codificado', async () => {
        const captura = createCapturedLogger();
        const app = createApp({
            logger: captura.logger,
            extraPublicRoutes: (router) => {
                router.get('/x/:id', (req, res) => {
                    res.json({ id: req.params.id });
                });
            },
        });

        const respuesta = await request(app).get('/api/v1/x/%E0%A4%A');

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.codigo).toBe('VALIDACION');
        expect(respuesta.body.errores).toEqual([{ campo: 'parametros', mensaje: expect.any(String) }]);
        expect(captura.lineas.map((linea) => linea.nivel)).toEqual(['warn']); // solo la línea de la petición
    });

    it('registra cada petición una vez, incluido el 404 y el 500, sin datos sensibles', async () => {
        const captura = createCapturedLogger();
        const app = createApp({
            logger: captura.logger,
            extraPublicRoutes: (router) => {
                router.get('/falla', () => {
                    throw new Error('detalle interno');
                });
            },
        });

        await request(app).get('/api/health');
        await request(app).get('/api/nada?busqueda=Ana');
        await request(app).get('/api/v1/falla').set('Cookie', 'access_token=SECRETO');

        const peticiones = captura.lineas.filter((linea) => linea.msg === 'peticion');
        expect(peticiones.map((linea) => [linea.ruta, linea.estado])).toEqual([
            ['/api/health', 200],
            ['/api/nada', 404],
            ['/api/v1/falla', 500],
        ]);
        expect(captura.lineas.some((linea) => linea.msg === 'error no previsto')).toBe(true);
        expect(captura.texto).not.toContain('SECRETO');
        expect(captura.texto).not.toContain('Ana');
    });
});
