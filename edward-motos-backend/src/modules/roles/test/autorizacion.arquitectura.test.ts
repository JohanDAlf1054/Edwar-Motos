import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router, type RequestHandler } from 'express';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { listProductionSourceFiles, stripComments } from '../../../test-utils/codigo-fuente.js';

const RAIZ_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * Carpetas de producción que pueden leer las tablas de roles y permisos: el módulo de roles, la semilla (que
 * las llena) y las ayudas de prueba (que crean roles de mentira). Los demás módulos usan el servicio de roles.
 */
const CARPETAS_PERMITIDAS = ['modules/roles/', 'seed/', 'test-utils/'];

/** Lo que una prueba ve de una capa de un router de Express 5 (parte de su estructura interna). */
interface CapaDeRouter {
    handle?: unknown;
    route?: { path: unknown; methods: Record<string, boolean>; stack: { handle: unknown }[] };
}

/** Una ruta encontrada al recorrer un router, y si declara su autorización antes que cualquier otro manejador. */
interface RutaRecorrida {
    metodo: string;
    ruta: string;
    declaraAutorizacion: boolean;
}

let getAuthorizationMark: typeof import('../autorizacion.middleware.js').getAuthorizationMark;
let requirePermission: typeof import('../autorizacion.middleware.js').requirePermission;
let allowWithoutPermission: typeof import('../autorizacion.middleware.js').allowWithoutPermission;
let MOTIVOS_SIN_PERMISO: typeof import('../autorizacion.middleware.js').MOTIVOS_SIN_PERMISO;
let createV1Router: typeof import('../../../routes.js').createV1Router;
let requireAuth: typeof import('../../autenticacion/index.js').requireAuth;

beforeAll(async () => {
    // env.ts solo exige que existan: estas pruebas no abren ninguna conexión
    process.env.DATABASE_URL ??= 'postgresql://usuario:clave@localhost:5433/edwar';
    process.env.MONGODB_URI ??= 'mongodb://localhost:27017/edwar?replicaSet=rs0';
    ({ getAuthorizationMark, requirePermission, allowWithoutPermission, MOTIVOS_SIN_PERMISO } = await import(
        '../autorizacion.middleware.js'
    ));
    ({ createV1Router } = await import('../../../routes.js'));
    ({ requireAuth } = await import('../../autenticacion/index.js'));
});

/**
 * Recorre un router de Express en profundidad y devuelve sus rutas, cada una con si declara su autorización
 * antes que cualquier otro manejador (la autorización va después de autenticar y antes de validar):
 *
 * - con la marca de `requirePermission` o de `allowWithoutPermission` como **primer** manejador de la propia
 *   ruta, de modo que un `validateRequest` (o cualquier otro middleware) escrito antes la hace fallar, o
 * - con un `router.use(requirePermission(...))` anterior del mismo router (o de un router que lo contiene),
 *   que cubre las rutas que se registran después de él y no las anteriores. Un `router.use` con
 *   `allowWithoutPermission` no cubre nada: esa exención es por acción y se declara en cada ruta.
 *
 * Un `router.use(...)` con un manejador que no es un router recorrible ni una marca (una función que responde,
 * una sub-aplicación de Express, un router envuelto en una función) se informa como una entrada `USE` sin
 * declaración: responde sin que el recorrido pueda ver sus rutas.
 *
 * Límite: el recorrido no mira el prefijo de un `router.use('/x', ...)`, así que un permiso así también cubre
 * las rutas ajenas a `/x` que se registren después.
 *
 * @param capas - Capas del router (`router.stack`) a recorrer.
 * @param cubierto - Si un `router.use(requirePermission(...))` de un router exterior ya cubre a estas capas.
 * @returns Una entrada por método y ruta, en el orden en que se registraron.
 */
function walkLayers(capas: CapaDeRouter[], cubierto = false): RutaRecorrida[] {
    const rutas: RutaRecorrida[] = [];
    let cubiertoAqui = cubierto;

    for (const capa of capas) {
        if (capa.route) {
            const primero = capa.route.stack[0];
            const declara = cubiertoAqui || (primero !== undefined && getAuthorizationMark(primero.handle) !== undefined);
            for (const metodo of Object.keys(capa.route.methods)) {
                rutas.push({ metodo: metodo.toUpperCase(), ruta: String(capa.route.path), declaraAutorizacion: declara });
            }
        } else if (Array.isArray((capa.handle as { stack?: unknown } | undefined)?.stack)) {
            rutas.push(...walkLayers((capa.handle as Router).stack as CapaDeRouter[], cubiertoAqui));
        } else if (getAuthorizationMark(capa.handle)?.tipo === 'PERMISO') {
            cubiertoAqui = true;
        } else {
            const nombre = typeof capa.handle === 'function' && capa.handle.name ? capa.handle.name : '(anónimo)';
            rutas.push({ metodo: 'USE', ruta: nombre, declaraAutorizacion: cubiertoAqui });
        }
    }
    return rutas;
}

/**
 * Recorre un router de Express en profundidad (ver `walkLayers`).
 *
 * @param router - Router de Express a recorrer.
 * @returns Una entrada por método y ruta, en el orden en que se registraron.
 */
function walkRoutes(router: Router): RutaRecorrida[] {
    return walkLayers(router.stack as CapaDeRouter[]);
}

/**
 * Recorre todo lo que el router completo de `/api/v1` tiene montado después de `requireAuth`: es la zona
 * protegida, también si alguien monta algo directamente en `router` y no en `protegido`.
 *
 * @param router - Router completo de `/api/v1` (`createV1Router().router`).
 * @returns Una entrada por método y ruta de la zona protegida.
 * @throws {Error} Si `requireAuth` no está en el router: la prueba ya no sabría dónde empieza la zona.
 */
function walkProtectedZone(router: Router): RutaRecorrida[] {
    const capas = router.stack as CapaDeRouter[];
    const indice = capas.findIndex((capa) => capa.handle === requireAuth);
    if (indice < 0) {
        throw new Error('requireAuth no está en el router de /api/v1: no se sabe dónde empieza la zona protegida');
    }
    return walkLayers(capas.slice(indice + 1));
}

/**
 * Describe las rutas que no declaran su autorización, para el mensaje de una prueba que falla.
 *
 * @param rutas - Rutas recorridas.
 * @returns Una línea «MÉTODO /ruta» por cada ruta sin declaración; vacío si todas la declaran.
 */
function listUndeclaredRoutes(rutas: RutaRecorrida[]): string[] {
    return rutas.filter((ruta) => !ruta.declaraAutorizacion).map((ruta) => `${ruta.metodo} ${ruta.ruta}`);
}

const MANEJADOR: RequestHandler = (_req, res) => {
    res.json({});
};

describe('toda ruta protegida declara su autorización', () => {
    it('cada ruta de la zona protegida declara requirePermission o allowWithoutPermission', () => {
        const rutas = walkProtectedZone(createV1Router().router);

        expect(listUndeclaredRoutes(rutas)).toEqual([]);
    });

    it('el recorrido ve las rutas reales: al menos GET /me, para que la prueba anterior no pase en vacío', () => {
        const rutas = walkProtectedZone(createV1Router().router);

        expect(rutas).toContainEqual({ metodo: 'GET', ruta: '/me', declaraAutorizacion: true });
    });

    it('las rutas públicas no se revisan aquí: no existe ninguna hoy y el inventario lo fija routes.test.ts', () => {
        expect(walkRoutes(createV1Router().publico)).toEqual([]);
    });
});

describe('el recorrido de rutas (casos propios)', () => {
    it('detecta una ruta sin declaración y la nombra', () => {
        const router = Router();
        router.get('/olvidada', MANEJADOR);

        expect(listUndeclaredRoutes(walkRoutes(router))).toEqual(['GET /olvidada']);
    });

    it('acepta una ruta con requirePermission y una con allowWithoutPermission', () => {
        const router = Router();
        router.get('/con-permiso', requirePermission('CLIENTES', 'VER'), MANEJADOR);
        router.get('/mi-cuenta', allowWithoutPermission('CUENTA_PROPIA'), MANEJADOR);

        expect(walkRoutes(router)).toEqual([
            { metodo: 'GET', ruta: '/con-permiso', declaraAutorizacion: true },
            { metodo: 'GET', ruta: '/mi-cuenta', declaraAutorizacion: true },
        ]);
    });

    it('cada método de una misma ruta cuenta por separado', () => {
        const router = Router();
        router.get('/clientes', requirePermission('CLIENTES', 'VER'), MANEJADOR);
        router.post('/clientes', MANEJADOR);

        expect(listUndeclaredRoutes(walkRoutes(router))).toEqual(['POST /clientes']);
    });

    it('una marca en router.use cubre las rutas que se registran después y no las anteriores', () => {
        const router = Router();
        router.get('/antes', MANEJADOR);
        router.use(requirePermission('MARCAS', 'VER'));
        router.get('/despues', MANEJADOR);
        router.post('/despues-tambien', MANEJADOR);

        expect(listUndeclaredRoutes(walkRoutes(router))).toEqual(['GET /antes']);
    });

    it('una ruta con un manejador antes de requirePermission no cumple: la validación no va antes del permiso', () => {
        const router = Router();
        const validar: RequestHandler = (_req, _res, next) => {
            next();
        };
        router.post('/clientes', validar, requirePermission('CLIENTES', 'CREAR'), MANEJADOR);
        router.post('/ordenes', requirePermission('ORDENES_SERVICIO', 'CREAR'), validar, MANEJADOR);

        expect(listUndeclaredRoutes(walkRoutes(router))).toEqual(['POST /clientes']);
    });

    it('lo mismo con allowWithoutPermission: debe ser el primer manejador de la ruta', () => {
        const router = Router();
        const validar: RequestHandler = (_req, _res, next) => {
            next();
        };
        router.post('/mi-cuenta', validar, allowWithoutPermission('CUENTA_PROPIA'), MANEJADOR);

        expect(listUndeclaredRoutes(walkRoutes(router))).toEqual(['POST /mi-cuenta']);
    });

    it('un router.use con allowWithoutPermission no exime en bloque: cada ruta declara su exención', () => {
        const router = Router();
        router.use(allowWithoutPermission('CUENTA_PROPIA'));
        router.get('/a', MANEJADOR);
        router.get('/b', allowWithoutPermission('CUENTA_PROPIA'), MANEJADOR);

        // El router.use con la exención se informa él mismo y no cubre a /a; /b sí declara la suya
        expect(listUndeclaredRoutes(walkRoutes(router))).toEqual(['USE passThrough', 'GET /a']);
    });

    it.each([
        ['una función que responde', () => (_req: unknown, res: { json: (v: unknown) => void }) => res.json({ secreto: 1 })],
        ['una sub-aplicación de Express', () => express()],
        ['un router envuelto en una función', () => {
            const interno = Router();
            interno.get('/x', MANEJADOR);
            return (req: never, res: never, next: never) => interno(req, res, next);
        }],
    ])('un router.use con %s y sin marca se informa como ruta sin declarar', (_descripcion, crear) => {
        const router = Router();
        router.use('/fuga', crear() as unknown as RequestHandler);

        const sinDeclarar = listUndeclaredRoutes(walkRoutes(router));

        expect(sinDeclarar).toHaveLength(1);
        expect(sinDeclarar[0]).toMatch(/^USE /);
    });

    it('un router.use sin marca después de un requirePermission del mismo router queda cubierto', () => {
        const router = Router();
        router.use(requirePermission('CLIENTES', 'VER'));
        router.use('/cubierta', (_req, res) => {
            res.json({});
        });

        expect(listUndeclaredRoutes(walkRoutes(router))).toEqual([]);
    });

    it('walkProtectedZone ve lo que se monta en el router completo después de requireAuth', () => {
        const { router, protegido } = createV1Router();
        router.use('/fuga', ((_req, res) => {
            res.json({});
        }) as RequestHandler);
        protegido.get('/otra', MANEJADOR);

        expect(listUndeclaredRoutes(walkProtectedZone(router)).sort()).toEqual(['GET /otra', 'USE (anónimo)']);
    });

    it('walkProtectedZone no mira lo anterior a requireAuth (requireCsrf y las rutas públicas)', () => {
        const { router, publico } = createV1Router();
        publico.get('/entrar', MANEJADOR);

        expect(listUndeclaredRoutes(walkProtectedZone(router))).toEqual([]);
    });

    it('walkProtectedZone falla si requireAuth ya no está en el router', () => {
        expect(() => walkProtectedZone(Router())).toThrow('requireAuth no está');
    });

    it('detecta una ruta sin declaración dentro de un router anidado', () => {
        const interno = Router();
        interno.get('/profunda', MANEJADOR);
        const externo = Router();
        externo.use('/modulo', interno);

        expect(listUndeclaredRoutes(walkRoutes(externo))).toEqual(['GET /profunda']);
    });

    it('una marca en el router exterior cubre las rutas de un router anidado posterior', () => {
        const interno = Router();
        interno.get('/cubierta', MANEJADOR);
        const externo = Router();
        externo.use(requirePermission('CLIENTES', 'VER'));
        externo.use('/modulo', interno);

        expect(listUndeclaredRoutes(walkRoutes(externo))).toEqual([]);
    });

    it('un middleware cualquiera, sin marca, no cubre nada', () => {
        const router = Router();
        router.use((_req, _res, next) => {
            next();
        });
        router.get('/sola', MANEJADOR);

        expect(listUndeclaredRoutes(walkRoutes(router))).toEqual(['USE (anónimo)', 'GET /sola']);
    });

    it('un router vacío no tiene rutas', () => {
        expect(walkRoutes(Router())).toEqual([]);
    });

    it('getAuthorizationMark solo reconoce los middlewares de este módulo', () => {
        expect(getAuthorizationMark(MANEJADOR)).toBeUndefined();
        expect(getAuthorizationMark(requirePermission('ROLES', 'VER'))).toEqual({ tipo: 'PERMISO', clave: 'ROLES:VER' });
    });
});

describe('MOTIVOS_SIN_PERMISO', () => {
    // Esta lista es el inventario de los motivos por los que una ruta protegida no exige permiso. La ERS (3.3)
    // solo exime las acciones sobre la propia cuenta: un motivo nuevo se agrega aquí a propósito, para que no
    // pase inadvertido en una revisión (igual que RUTAS_SIN_CSRF).
    it('hoy solo existe el de la propia cuenta', () => {
        expect([...MOTIVOS_SIN_PERMISO]).toEqual(['CUENTA_PROPIA']);
        expect(Object.isFrozen(MOTIVOS_SIN_PERMISO)).toBe(true);
    });
});

const PALABRAS_DE_LAS_TABLAS = [
    /\brolPermiso\b/, // el modelo de Prisma de `rol_permiso`, con cualquier cliente (`prisma`, `tx`...)
    // el modelo `permiso` de Prisma con una operación: `prisma.permiso.findMany`, `tx.permiso.upsert`...
    /\.\s*permiso\s*\.\s*(?:find|create|update|upsert|delete|count|aggregate|groupBy)/,
    /\[\s*['"](?:permiso|rolPermiso)['"]\s*\]/, // `prisma['permiso']`
    /\{[^}]*\bpermiso\b[^}]*\}\s*=\s*(?:prisma|tx|client)\b/, // `const { permiso } = prisma`
    /\bpermisos\s*:\s*(?:\{|true)/, // la relación de Prisma: `include: { permisos: ... }`, `select: { permisos: true }`
    /\brol_permiso\b/, // la tabla en una consulta SQL
    /\b(?:from|join|into|update)\s+(?:"?\w+"?\s*\.\s*)?"?permiso\b/i, // `FROM permiso`, `FROM public."permiso"`
    /\bfrom\s+[\w".]+\s*,\s*"?permiso\b/i, // `FROM rol, permiso`
    /rol\.repository/,
    /permisos\.cache/,
];

/**
 * Busca en un código las formas de acceder a las tablas de roles y permisos o a las piezas internas del
 * módulo de roles (su repositorio y su caché).
 *
 * @param codigo - Texto del archivo.
 * @returns Lo que encontró; vacío si no hay nada.
 */
function findRolesInternalsUsage(codigo: string): string[] {
    const limpio = stripComments(codigo);
    return PALABRAS_DE_LAS_TABLAS.filter((patron) => patron.test(limpio)).map((patron) => `usa ${patron.source}`);
}

/**
 * Lista los archivos de producción fuera de las carpetas permitidas que acceden a las tablas de roles y
 * permisos o a los internos del módulo de roles.
 *
 * @param raiz - Carpeta `src/` a revisar.
 * @returns Una línea «archivo: motivo» por cada uso indebido.
 */
function findIndebidos(raiz: string): string[] {
    return listProductionSourceFiles(raiz)
        .filter((archivo) => !CARPETAS_PERMITIDAS.some((carpeta) => archivo.startsWith(carpeta)))
        .flatMap((archivo) =>
            findRolesInternalsUsage(readFileSync(path.join(raiz, archivo), 'utf8')).map((motivo) => `${archivo}: ${motivo}`),
        );
}

describe('los demás módulos usan el servicio de roles, no sus tablas ni sus internos', () => {
    it('ningún archivo de producción fuera del módulo de roles, la semilla y las ayudas de prueba las usa', () => {
        expect(findIndebidos(RAIZ_SRC)).toEqual([]);
    });

    describe('el detector (casos propios)', () => {
        let temporal: string | undefined;

        afterEach(() => {
            if (temporal) {
                rmSync(temporal, { recursive: true, force: true });
                temporal = undefined;
            }
        });

        /**
         * Crea una carpeta temporal con los archivos dados.
         *
         * @param archivos - Ruta relativa y contenido de cada archivo.
         * @returns La carpeta, que se borra después de cada prueba.
         */
        function createSource(archivos: Record<string, string>): string {
            temporal = mkdtempSync(path.join(tmpdir(), 'autorizacion-arquitectura-'));
            for (const [ruta, contenido] of Object.entries(archivos)) {
                mkdirSync(path.dirname(path.join(temporal, ruta)), { recursive: true });
                writeFileSync(path.join(temporal, ruta), contenido);
            }
            return temporal;
        }

        it('detecta el uso del repositorio, de la caché y de las tablas desde otro módulo', () => {
            const raiz = createSource({
                'modules/clientes/a.ts': "import { x } from '../roles/rol.repository.js';",
                'modules/clientes/b.ts': "import { c } from '../roles/permisos.cache.js';",
                'modules/clientes/c.ts': 'await prisma.permiso.findMany();',
                'modules/clientes/d.ts': 'await tx.rolPermiso.deleteMany({});',
                'modules/clientes/e.ts': 'await tx.permiso.findMany();',
                'modules/clientes/f.ts': 'await cliente\n    .permiso\n    .findMany();',
                'modules/clientes/g.ts': 'await prisma.$queryRaw`SELECT * FROM rol_permiso`;',
                'modules/clientes/h.ts': 'await prisma.$queryRaw`SELECT clave FROM permiso WHERE id = 1`;',
                'modules/clientes/i.ts': 'await prisma.rol.findFirst({ include: { permisos: { include: { permiso: true } } } });',
                'modules/clientes/j.ts': 'await prisma.usuario.findUnique({ select: { rol: { select: { permisos: true } } } });',
                'modules/clientes/k.ts': "await prisma['permiso'].findMany();",
                'modules/clientes/l.ts': 'const { permiso } = prisma;',
                'modules/clientes/m.ts': 'await prisma.$queryRaw`SELECT * FROM public.permiso`;',
                'modules/clientes/n.ts': 'await prisma.$queryRaw`SELECT * FROM "public"."permiso"`;',
                'modules/clientes/o.ts': 'await prisma.$queryRaw`SELECT * FROM rol, permiso`;',
            });

            expect(findIndebidos(raiz).map((linea) => linea.split(':')[0])).toEqual([
                'modules/clientes/a.ts',
                'modules/clientes/b.ts',
                'modules/clientes/c.ts',
                'modules/clientes/d.ts',
                'modules/clientes/e.ts',
                'modules/clientes/f.ts',
                'modules/clientes/g.ts',
                'modules/clientes/h.ts',
                'modules/clientes/i.ts',
                'modules/clientes/j.ts',
                'modules/clientes/k.ts',
                'modules/clientes/l.ts',
                'modules/clientes/m.ts',
                'modules/clientes/n.ts',
                'modules/clientes/o.ts',
            ]);
        });

        it('no confunde palabras parecidas: permisos, el módulo de permisos de una pantalla o un texto de SQL ajeno', () => {
            const raiz = createSource({
                'modules/clientes/a.ts': 'const permisos = await getUserAccess(1); permisos.has("CLIENTES:VER");',
                'modules/clientes/b.ts': 'interface Perfil { permisos: ReadonlySet<string> } const lista = { permisos: [] as string[] };',
                'modules/clientes/c.ts': 'await prisma.$queryRaw`SELECT * FROM cliente WHERE nombre = ${permiso}`;',
                'modules/clientes/d.ts': 'const accion = fila.permiso.accion;',
            });

            expect(findIndebidos(raiz)).toEqual([]);
        });

        it('no cuenta un comentario ni los archivos de las carpetas permitidas ni un archivo de prueba', () => {
            const raiz = createSource({
                'modules/clientes/a.ts': '// usa rol.repository solo en este comentario\nexport const a = 1;',
                'modules/roles/rol.repository.ts': 'await prisma.rolPermiso.findMany();',
                'seed/seed.ts': 'await tx.rolPermiso.deleteMany({});',
                'test-utils/sesiones.ts': 'await prisma.permiso.upsert({});',
                'modules/clientes/test/a.test.ts': 'await prisma.permiso.findMany();',
            });

            expect(findIndebidos(raiz)).toEqual([]);
        });
    });
});
