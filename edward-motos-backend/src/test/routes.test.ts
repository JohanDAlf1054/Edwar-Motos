import type { Router } from 'express';
import { beforeAll, describe, expect, it } from 'vitest';

/** Capa de un router de Express, con la parte de su estructura interna que lee la prueba. */
interface CapaDeRouter {
    route?: { path: unknown; methods: Record<string, boolean> };
    handle?: { stack?: CapaDeRouter[] };
}

let createV1Router: typeof import('../routes.js').createV1Router;
let requireAuth: typeof import('../modules/autenticacion/index.js').requireAuth;
let requireCsrf: typeof import('../modules/autenticacion/index.js').requireCsrf;
let RUTAS_SIN_CSRF: typeof import('../modules/autenticacion/csrf.middleware.js').RUTAS_SIN_CSRF;

beforeAll(async () => {
    // env.ts solo exige que existan: estas pruebas no abren ninguna conexión
    process.env.DATABASE_URL ??= 'postgresql://usuario:clave@localhost:5433/edwar';
    process.env.MONGODB_URI ??= 'mongodb://localhost:27017/edwar?replicaSet=rs0';
    ({ createV1Router } = await import('../routes.js'));
    ({ requireAuth, requireCsrf } = await import('../modules/autenticacion/index.js'));
    ({ RUTAS_SIN_CSRF } = await import('../modules/autenticacion/csrf.middleware.js'));
});

/**
 * Lista las rutas que tiene registradas un router, como «MÉTODO /ruta», ordenadas.
 *
 * @param router - Router de Express.
 * @returns Una entrada por método y ruta; vacío si no tiene rutas.
 */
function listRoutes(router: Router): string[] {
    const rutas = (router.stack as CapaDeRouter[]).flatMap((capa) =>
        capa.route
            ? Object.keys(capa.route.methods).map((metodo) => `${metodo.toUpperCase()} ${String(capa.route?.path)}`)
            : [],
    );
    return rutas.sort();
}

describe('createV1Router', () => {
    it('monta primero requireCsrf, después las rutas públicas, luego requireAuth y al final las protegidas', () => {
        const { router, publico, protegido } = createV1Router();
        const capas = router.stack as { handle: unknown }[];

        expect(capas).toHaveLength(4);
        expect(capas[0]?.handle).toBe(requireCsrf);
        expect(capas[1]?.handle).toBe(publico);
        expect(capas[2]?.handle).toBe(requireAuth);
        expect(capas[3]?.handle).toBe(protegido);
    });

    it('crea routers nuevos en cada llamada, para que una aplicación no comparta rutas con otra', () => {
        const uno = createV1Router();
        const otro = createV1Router();

        expect(uno.publico).not.toBe(otro.publico);
        expect(uno.protegido).not.toBe(otro.protegido);
    });

    // Esta lista es el inventario de rutas sin autenticación de la API. Al agregar el inicio de sesión, la
    // recuperación de contraseña o el logotipo público (HU-013 y siguientes) se escriben aquí a propósito:
    // una ruta pública nueva no puede pasar inadvertida en una revisión.
    it('hoy no hay ninguna ruta pública registrada', () => {
        expect(listRoutes(createV1Router().publico)).toEqual([]);
    });

    // Esta lista es el inventario de rutas que modifican datos y no exigen el token anti-CSRF (HT-11). Las que
    // se usan sin sesión (el inicio de sesión y la recuperación de contraseña) se declaran aquí y en
    // RUTAS_SIN_CSRF a propósito: una exención nueva no puede pasar inadvertida en una revisión.
    it('solo el inicio de sesión está exento del token anti-CSRF', () => {
        expect(RUTAS_SIN_CSRF).toEqual([{ metodo: 'POST', ruta: '/api/v1/auth/login' }]);
    });

    // La zona protegida ya trae el router de usuarios; las rutas de dominio llegan con sus historias y cada una
    // declara su permiso (autorizacion.arquitectura.test.ts recorre todas)
    it('la zona protegida monta los routers de usuarios, catálogos, clientes, vehículos y órdenes', () => {
        const { protegido } = createV1Router();
        const capas = protegido.stack as CapaDeRouter[];

        expect(capas).toHaveLength(5);
        expect(listRoutes(capas[0]?.handle as unknown as Router)).toContain('GET /me');
    });

    it('listRoutes ve las rutas registradas, para que la prueba anterior no pase en vacío', () => {
        const { publico } = createV1Router();
        publico.get('/ejemplo', () => {});
        publico.post('/ejemplo', () => {});

        expect(listRoutes(publico)).toEqual(['GET /ejemplo', 'POST /ejemplo']);
    });
});
