// La paginación de punta a punta sobre PostgreSQL (RNF19, HT-19). Todavía no hay listados de dominio, así que
// una ruta auxiliar pagina la tabla `usuario` como lo hará el repositorio de cada historia.
import {
    calculateTotalPages,
    COOKIE_TOKEN_ACCESO,
    createListQuerySchema,
    createPageSchema,
    idSchema,
    normalizeSearchText,
    PAGINA_MAXIMA,
    respuestaErrorSchema,
} from '@edwar-motos/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createCapturedLogger } from '../../test-utils/log-capture.js';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../test-utils/postgres.js';
import { createTestRole, createTestSession, createTestUser, HASH_DE_RELLENO } from '../../test-utils/sesiones.js';

const consultaSchema = createListQuerySchema({ rol: idSchema });
const respuestaSchema = createPageSchema(z.object({ id: z.number(), nombre: z.string() }));

let url: string;
let prisma: typeof import('../prisma.js').prisma;
let disconnectPrisma: typeof import('../prisma.js').disconnectPrisma;
let app: ReturnType<typeof import('../../app.js').createApp>;
let cookie: string;
let rolListado: number;
let rolEmpates: number;
/** Veces que la consulta llegó a ejecutarse: una petición inválida no debe sumar. */
let ejecuciones = 0;

/**
 * Inserta usuarios de relleno de un rol, con nombres y fechas de creación elegidos.
 *
 * @param rolId - Rol por el que filtra el listado.
 * @param filas - Nombre y fecha de creación de cada usuario, en orden de inserción.
 * @param prefijo - Dígito que hace únicas las identificaciones y los correos de cada grupo.
 * @returns Una promesa que se resuelve al insertar.
 * @throws Si PostgreSQL rechaza la inserción.
 */
async function insertUsers(rolId: number, filas: { nombre: string; fechaCreacion: Date }[], prefijo: number) {
    await prisma.usuario.createMany({
        data: filas.map((fila, indice) => ({
            ...fila,
            identificacion: `${prefijo}00000${String(indice).padStart(3, '0')}`,
            correo: `listado-${prefijo}-${indice}@ejemplo.com`,
            contrasenaHash: HASH_DE_RELLENO,
            rolId: BigInt(rolId),
        })),
    });
}

/**
 * Consulta el listado auxiliar con la sesión de la prueba.
 *
 * @param consulta - Query string sin el `?`.
 * @returns La petición de Supertest.
 */
function getList(consulta: string) {
    return request(app).get(`/api/v1/aux-listado?${consulta}`).set('Cookie', cookie);
}

/**
 * Pide una página que debe salir bien y valida el cuerpo contra el contrato.
 *
 * @param consulta - Query string sin el `?`.
 * @returns La respuesta ya validada.
 * @throws Si el estado no es 200 o el cuerpo no cumple el esquema.
 */
async function fetchPage(consulta: string) {
    const respuesta = await getList(consulta);
    expect(respuesta.status).toBe(200);
    return respuestaSchema.parse(respuesta.body);
}

beforeAll(async () => {
    url = await createMigratedTestDatabase();
    // La instancia única de Prisma se importa ya apuntando a la base temporal
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
    ({ prisma, disconnectPrisma } = await import('../prisma.js'));
    const { createApp } = await import('../../app.js');
    const { signAccessToken } = await import('../../modules/autenticacion/token-acceso.js');
    const { requirePermission } = await import('../../modules/roles/index.js');
    const { validateRequest, getValidatedInput } = await import('../../http/validate.js');
    const { bigintToNumber } = await import('../bigint.js');
    const { buildPage, createNewestFirstOrder, getPageWindow } = await import('../paginacion.js');

    app = createApp({
        logger: createCapturedLogger().logger,
        healthChecks: { postgresql: async () => {}, mongodb: async () => {} },
        extraProtectedRoutes: (router) => {
            router.get(
                '/aux-listado',
                requirePermission('USUARIOS', 'VER'),
                validateRequest({ query: consultaSchema }),
                async (_req, res) => {
                    ejecuciones += 1;
                    const { query } = getValidatedInput<{ query: z.infer<typeof consultaSchema> }>(res);
                    const where = {
                        rolId: BigInt(query.rol),
                        ...(query.busqueda && { textoBusqueda: { contains: normalizeSearchText(query.busqueda) } }),
                    };
                    const [filas, total] = await Promise.all([
                        prisma.usuario.findMany({
                            where,
                            select: { id: true, nombre: true },
                            orderBy: createNewestFirstOrder(),
                            ...getPageWindow(query),
                        }),
                        prisma.usuario.count({ where }),
                    ]);
                    res.json(
                        buildPage(
                            filas.map((fila) => ({ id: bigintToNumber(fila.id), nombre: fila.nombre })),
                            total,
                            query,
                        ),
                    );
                },
            );
        },
    });

    const rolConsulta = await createTestRole(prisma, { permisos: ['USUARIOS:VER'] });
    const usuarioId = await createTestUser(prisma, { rolId: rolConsulta });
    const sesionId = await createTestSession(prisma, usuarioId);
    cookie = `${COOKIE_TOKEN_ACCESO}=${await signAccessToken({ usuarioId, sesionId })}`;

    rolListado = await createTestRole(prisma);
    rolEmpates = await createTestRole(prisma);
    // 45 usuarios, cada uno un minuto más reciente que el anterior; 12 se apellidan «Rójas»
    await insertUsers(
        rolListado,
        Array.from({ length: 45 }, (_, indice) => ({
            nombre: `${indice < 12 ? 'Rójas' : 'Pérez'} ${String(indice + 1).padStart(2, '0')}`,
            fechaCreacion: new Date(Date.UTC(2026, 0, 1, 0, indice)),
        })),
        1,
    );
    // 25 usuarios creados en el mismo instante, como las marcas de la semilla
    await insertUsers(
        rolEmpates,
        Array.from({ length: 25 }, (_, indice) => ({
            nombre: `Empate ${indice}`,
            fechaCreacion: new Date(Date.UTC(2026, 0, 1)),
        })),
        2,
    );
}, 60_000);

afterAll(async () => {
    await disconnectPrisma?.();
    if (url) {
        await dropPostgresTestDatabase(url);
    }
    vi.unstubAllEnvs();
}, 30_000);

/**
 * Saca el número final de cada nombre, para comprobar el orden de una página.
 *
 * @param registros - Registros de la página.
 * @returns Los números, en el orden recibido.
 */
function listNumbers(registros: { nombre: string }[]) {
    return registros.map((registro) => Number(registro.nombre.split(' ')[1]));
}

describe('listado paginado sobre PostgreSQL', () => {
    it('por defecto trae los 10 más recientes, el total y con él 5 páginas (HT-19, escenario 1)', async () => {
        const pagina = await fetchPage(`rol=${rolListado}`);

        expect(listNumbers(pagina.registros)).toEqual([45, 44, 43, 42, 41, 40, 39, 38, 37, 36]);
        expect(pagina).toMatchObject({ total: 45, pagina: 1, tamano: 10 });
        expect(calculateTotalPages(pagina.total, pagina.tamano)).toBe(5);
    });

    it('con 30 por página trae 30 y quedan 2 páginas (HT-19, escenario 2)', async () => {
        const pagina = await fetchPage(`rol=${rolListado}&tamano=30`);

        expect(pagina.registros).toHaveLength(30);
        expect(pagina).toMatchObject({ total: 45, tamano: 30 });
        expect(calculateTotalPages(pagina.total, pagina.tamano)).toBe(2);
    });

    it('la última página trae los 5 más antiguos', async () => {
        const pagina = await fetchPage(`rol=${rolListado}&pagina=5`);

        expect(listNumbers(pagina.registros)).toEqual([5, 4, 3, 2, 1]);
        expect(pagina.total).toBe(45);
    });

    it.each([6, PAGINA_MAXIMA])('la página %i responde 200 vacía con el total real', async (numero) => {
        const pagina = await fetchPage(`rol=${rolListado}&pagina=${numero}`);

        expect(pagina).toEqual({ registros: [], total: 45, pagina: numero, tamano: 10 });
    });

    it('la búsqueda se aplica antes de paginar, sin distinguir mayúsculas ni tildes', async () => {
        const primera = await fetchPage(`rol=${rolListado}&busqueda=ROJAS`);
        const segunda = await fetchPage(`rol=${rolListado}&busqueda=ROJAS&pagina=2`);

        expect(primera.registros).toHaveLength(10);
        expect(segunda.registros).toHaveLength(2);
        expect([primera.total, segunda.total]).toEqual([12, 12]);
    });

    it('una búsqueda sin coincidencias responde vacío con total 0', async () => {
        expect(await fetchPage(`rol=${rolListado}&busqueda=nadie`)).toMatchObject({ registros: [], total: 0 });
    });

    it('una búsqueda vacía o de solo espacios equivale a no buscar', async () => {
        expect((await fetchPage(`rol=${rolListado}&busqueda=`)).total).toBe(45);
        expect((await fetchPage(`rol=${rolListado}&busqueda=%20%20`)).total).toBe(45);
    });

    it('con la misma fecha de creación, ningún registro se repite ni falta entre páginas', async () => {
        const ids: number[] = [];
        for (const numero of [1, 2, 3]) {
            ids.push(...(await fetchPage(`rol=${rolEmpates}&pagina=${numero}`)).registros.map((fila) => fila.id));
        }

        expect(ids).toHaveLength(25);
        expect(new Set(ids).size).toBe(25);
        expect(ids).toEqual([...ids].sort((a, b) => b - a));
    });

    it.each([
        ['tamano=25', 'tamano'],
        ['tamano=0', 'tamano'],
        ['tamano=-10', 'tamano'],
        ['tamano=1000', 'tamano'],
        ['tamano=diez', 'tamano'],
        ['pagina=0', 'pagina'],
        ['pagina=-1', 'pagina'],
        ['pagina=1.5', 'pagina'],
        ['pagina=abc', 'pagina'],
        ['pagina=1e3', 'pagina'],
        ['pagina=', 'pagina'],
        [`pagina=${PAGINA_MAXIMA + 1}`, 'pagina'],
        ['pagina=99999999999999999999', 'pagina'],
        ['pagina=1&pagina=2', 'pagina'],
        [`busqueda=${'a'.repeat(101)}`, 'busqueda'],
        ['busqueda=a%00b', 'busqueda'],
    ])('rechaza «%s» con 400 sin ejecutar la consulta', async (parametros, campo) => {
        const antes = ejecuciones;

        const respuesta = await getList(`rol=${rolListado}&${parametros}`);

        expect(respuesta.status).toBe(400);
        const error = respuestaErrorSchema.parse(respuesta.body);
        expect(error.codigo).toBe('VALIDACION');
        expect(error.errores?.map((detalle) => detalle.campo)).toContain(campo);
        expect(ejecuciones).toBe(antes);
    });

    it.each([
        ['tamano=25', 'tamano'],
        ['limite=5', 'limite'],
    ])('no ignora «%s» aunque venga después de 1000 pares', async (parametro, campo) => {
        const respuesta = await getList(`rol=${rolListado}${'&'.repeat(1000)}${parametro}`);

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.errores.map((detalle: { campo: string }) => detalle.campo)).toEqual([campo]);
    });

    it('rechaza un parámetro desconocido con «Campo no permitido.»', async () => {
        const respuesta = await getList(`rol=${rolListado}&limite=5`);

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.errores).toEqual([{ campo: 'limite', mensaje: 'Campo no permitido.' }]);
    });
});
