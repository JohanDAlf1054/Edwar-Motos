import { COOKIE_TOKEN_ACCESO, COOKIE_TOKEN_CSRF, COOKIE_TOKEN_RENOVACION } from '@edwar-motos/shared';
import express, { type Request, type Response } from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

let setAuthCookies: typeof import('../cookies-sesion.js').setAuthCookies;
let clearAuthCookies: typeof import('../cookies-sesion.js').clearAuthCookies;
let verifyCsrfToken: typeof import('../token-csrf.js').verifyCsrfToken;
let DURACION_TOKEN_ACCESO_SEGUNDOS: number;

beforeAll(async () => {
    // env.ts solo exige que existan: estas pruebas no abren ninguna conexión
    process.env.DATABASE_URL ??= 'postgresql://usuario:clave@localhost:5433/edwar';
    process.env.MONGODB_URI ??= 'mongodb://localhost:27017/edwar?replicaSet=rs0';
    ({ setAuthCookies, clearAuthCookies } = await import('../cookies-sesion.js'));
    ({ verifyCsrfToken } = await import('../token-csrf.js'));
    ({ DURACION_TOKEN_ACCESO_SEGUNDOS } = await import('../token-acceso.js'));
});

const INICIO = new Date('2026-12-05T08:00:00.000Z');
const HORA = 3600;
const TOKEN_ACCESO = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI3In0.firma-del-token';
const TOKEN_RENOVACION = 'valor-opaco-del-token-de-renovacion_0123456789';

/** Una cookie de `Set-Cookie` ya separada en nombre, valor y atributos (nombres en minúsculas). */
interface CookieEntregada {
    nombre: string;
    valor: string;
    atributos: Map<string, string>;
    cruda: string;
}

/**
 * Separa un encabezado `Set-Cookie` crudo en nombre, valor y atributos.
 *
 * @param cruda - Texto del encabezado, como lo envió Express.
 * @returns La cookie separada; los atributos sin valor (`HttpOnly`, `Secure`) quedan con texto vacío.
 */
function parseSetCookie(cruda: string): CookieEntregada {
    const [par = '', ...resto] = cruda.split('; ');
    const igual = par.indexOf('=');
    const atributos = new Map<string, string>();
    for (const atributo of resto) {
        const [clave = '', ...valor] = atributo.split('=');
        atributos.set(clave.toLowerCase(), valor.join('='));
    }
    return { nombre: par.slice(0, igual), valor: par.slice(igual + 1), atributos, cruda };
}

/**
 * Lee las cookies que entregó una respuesta de Supertest.
 *
 * @param res - Respuesta de Supertest.
 * @returns Las cookies por nombre, y la lista completa para contar repeticiones.
 */
function readCookies(res: request.Response): { porNombre: Record<string, CookieEntregada>; todas: CookieEntregada[] } {
    const crudas = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
    const todas = crudas.map(parseSetCookie);
    return { porNombre: Object.fromEntries(todas.map((c) => [c.nombre, c])), todas };
}

/**
 * Arma una aplicación mínima con una ruta de inicio de sesión de prueba y otra de cierre.
 *
 * @param opciones - Qué entregar en `/entrar`; `ahora` fija el reloj de `setAuthCookies`.
 * @returns La aplicación de Express.
 */
function buildApp(opciones: Parameters<typeof setAuthCookies>[1], ahora?: Date) {
    const app = express();
    app.post('/entrar', (_req: Request, res: Response) => {
        try {
            setAuthCookies(res, opciones, ahora);
            res.status(200).json({ ok: true });
        } catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.name : 'desconocido' });
        }
    });
    app.post('/salir', (_req: Request, res: Response) => {
        clearAuthCookies(res);
        res.status(204).end();
    });
    return app;
}

const OPCIONES_NORMALES = {
    tokenAcceso: TOKEN_ACCESO,
    tokenRenovacion: TOKEN_RENOVACION,
    sesionId: 12,
    venceEn: new Date(INICIO.getTime() + 12 * HORA * 1000),
};

describe('setAuthCookies', () => {
    it('entrega las tres cookies con sus atributos exactos', async () => {
        const res = await request(buildApp(OPCIONES_NORMALES, INICIO)).post('/entrar');
        const { porNombre, todas } = readCookies(res);

        expect(todas).toHaveLength(3);
        const acceso = porNombre[COOKIE_TOKEN_ACCESO]!;
        const renovacion = porNombre[COOKIE_TOKEN_RENOVACION]!;
        const csrf = porNombre[COOKIE_TOKEN_CSRF]!;

        expect(acceso.valor).toBe(TOKEN_ACCESO);
        expect([...acceso.atributos.keys()].sort()).toEqual(['expires', 'httponly', 'max-age', 'path', 'samesite', 'secure']);
        expect(acceso.atributos.get('path')).toBe('/api');
        expect(acceso.atributos.get('samesite')).toBe('Strict');

        expect(renovacion.valor).toBe(TOKEN_RENOVACION);
        expect([...renovacion.atributos.keys()].sort()).toEqual(['expires', 'httponly', 'max-age', 'path', 'samesite', 'secure']);
        expect(renovacion.atributos.get('path')).toBe('/api/v1/auth');
        expect(renovacion.atributos.get('samesite')).toBe('Strict');

        expect([...csrf.atributos.keys()].sort()).toEqual(['expires', 'max-age', 'path', 'samesite', 'secure']);
        expect(csrf.atributos.get('path')).toBe('/');
        expect(csrf.atributos.get('samesite')).toBe('Strict');
    });

    it('solo la cookie anti-CSRF carece de HttpOnly: es la única que la web puede leer', async () => {
        const { porNombre } = readCookies(await request(buildApp(OPCIONES_NORMALES, INICIO)).post('/entrar'));

        expect(porNombre[COOKIE_TOKEN_ACCESO]!.atributos.has('httponly')).toBe(true);
        expect(porNombre[COOKIE_TOKEN_RENOVACION]!.atributos.has('httponly')).toBe(true);
        expect(porNombre[COOKIE_TOKEN_CSRF]!.atributos.has('httponly')).toBe(false);
    });

    it('marca las tres como Secure y ninguna lleva Domain', async () => {
        const { todas } = readCookies(await request(buildApp(OPCIONES_NORMALES, INICIO)).post('/entrar'));

        for (const cookie of todas) {
            expect(cookie.atributos.has('secure')).toBe(true);
            expect(cookie.atributos.has('domain')).toBe(false);
        }
    });

    it('cada cookie aparece una sola vez', async () => {
        const { todas } = readCookies(await request(buildApp(OPCIONES_NORMALES, INICIO)).post('/entrar'));

        expect(new Set(todas.map((c) => c.nombre)).size).toBe(todas.length);
    });

    it('el token de acceso dura 15 minutos', async () => {
        const { porNombre } = readCookies(await request(buildApp(OPCIONES_NORMALES, INICIO)).post('/entrar'));

        expect(DURACION_TOKEN_ACCESO_SEGUNDOS).toBe(900);
        expect(porNombre[COOKIE_TOKEN_ACCESO]!.atributos.get('max-age')).toBe('900');
    });

    it('el token de renovación y la cookie anti-CSRF duran 12 horas al iniciar la sesión', async () => {
        const { porNombre } = readCookies(await request(buildApp(OPCIONES_NORMALES, INICIO)).post('/entrar'));

        expect(porNombre[COOKIE_TOKEN_RENOVACION]!.atributos.get('max-age')).toBe(String(12 * HORA));
        expect(porNombre[COOKIE_TOKEN_CSRF]!.atributos.get('max-age')).toBe(String(12 * HORA));
    });

    it('al renovar a las 5 horas no extiende la sesión: las cookies duran las 7 horas que restan', async () => {
        const ahora = new Date(INICIO.getTime() + 5 * HORA * 1000);
        const { porNombre } = readCookies(await request(buildApp(OPCIONES_NORMALES, ahora)).post('/entrar'));

        expect(porNombre[COOKIE_TOKEN_ACCESO]!.atributos.get('max-age')).toBe('900');
        expect(porNombre[COOKIE_TOKEN_RENOVACION]!.atributos.get('max-age')).toBe(String(7 * HORA));
        expect(porNombre[COOKIE_TOKEN_CSRF]!.atributos.get('max-age')).toBe(String(7 * HORA));
    });

    it.each([
        ['a punto de vencer (medio segundo)', 500],
        ['que vence en este instante', 0],
        ['ya vencida', -3_600_000],
    ])('con una sesión %s deja 1 segundo de vigencia, no cero ni negativa', async (_descripcion, restanteMs) => {
        const venceEn = new Date(INICIO.getTime() + restanteMs);
        const app = buildApp({ ...OPCIONES_NORMALES, venceEn }, INICIO);
        const { porNombre } = readCookies(await request(app).post('/entrar'));

        expect(porNombre[COOKIE_TOKEN_RENOVACION]!.atributos.get('max-age')).toBe('1');
        expect(porNombre[COOKIE_TOKEN_CSRF]!.atributos.get('max-age')).toBe('1');
    });

    it('nunca pasa de 12 horas, aunque venceEn esté más lejos', async () => {
        const venceEn = new Date(INICIO.getTime() + 400 * 24 * HORA * 1000);
        const { porNombre } = readCookies(await request(buildApp({ ...OPCIONES_NORMALES, venceEn }, INICIO)).post('/entrar'));

        expect(porNombre[COOKIE_TOKEN_RENOVACION]!.atributos.get('max-age')).toBe(String(12 * HORA));
        expect(porNombre[COOKIE_TOKEN_CSRF]!.atributos.get('max-age')).toBe(String(12 * HORA));
    });

    it('el token anti-CSRF entregado es válido y trae el id de la sesión', async () => {
        const { porNombre } = readCookies(await request(buildApp(OPCIONES_NORMALES, INICIO)).post('/entrar'));

        expect(verifyCsrfToken(porNombre[COOKIE_TOKEN_CSRF]!.valor)).toBe(12);
    });

    it('dos sesiones distintas reciben tokens anti-CSRF distintos, cada uno atado a la suya', async () => {
        const uno = readCookies(await request(buildApp({ ...OPCIONES_NORMALES, sesionId: 1 }, INICIO)).post('/entrar'));
        const dos = readCookies(await request(buildApp({ ...OPCIONES_NORMALES, sesionId: 2 }, INICIO)).post('/entrar'));

        expect(uno.porNombre[COOKIE_TOKEN_CSRF]!.valor).not.toBe(dos.porNombre[COOKIE_TOKEN_CSRF]!.valor);
        expect(verifyCsrfToken(uno.porNombre[COOKIE_TOKEN_CSRF]!.valor)).toBe(1);
        expect(verifyCsrfToken(dos.porNombre[COOKIE_TOKEN_CSRF]!.valor)).toBe(2);
    });

    it('el token anti-CSRF no sirve como token de acceso ni de renovación', async () => {
        const { porNombre } = readCookies(await request(buildApp(OPCIONES_NORMALES, INICIO)).post('/entrar'));
        const csrf = porNombre[COOKIE_TOKEN_CSRF]!.valor;

        expect(csrf).not.toBe(TOKEN_ACCESO);
        expect(csrf).not.toBe(TOKEN_RENOVACION);
        expect(csrf.split('.')).toHaveLength(3);
        expect(csrf.startsWith('eyJ')).toBe(false);
    });

    it('no escribe ningún token en el cuerpo de la respuesta', async () => {
        const res = await request(buildApp(OPCIONES_NORMALES, INICIO)).post('/entrar');
        const { porNombre } = readCookies(res);
        const cuerpo = res.text;

        expect(cuerpo).not.toContain(TOKEN_ACCESO);
        expect(cuerpo).not.toContain(TOKEN_RENOVACION);
        expect(cuerpo).not.toContain(porNombre[COOKIE_TOKEN_CSRF]!.valor);
    });

    it.each([
        ['vacío', ''],
        ['con espacios', 'valor con espacios'],
        ['con punto y coma', 'valor;otro'],
        ['con coma', 'a,b'],
        ['con comillas', '"valor"'],
        ['con un salto de línea', 'valor\nSet-Cookie: x=1'],
        ['con porcentaje', 'valor%20'],
        ['con letras fuera de ASCII', 'válido'],
        ['demasiado largo', 'a'.repeat(2049)],
    ])('rechaza un token de acceso %s', async (_descripcion, valor) => {
        const res = await request(buildApp({ ...OPCIONES_NORMALES, tokenAcceso: valor }, INICIO)).post('/entrar');

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'TypeError' });
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('rechaza un token de renovación inválido sin dejar cookies a medias', async () => {
        const res = await request(buildApp({ ...OPCIONES_NORMALES, tokenRenovacion: 'a;b' }, INICIO)).post('/entrar');

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'TypeError' });
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('rechaza un token que no es texto', async () => {
        const res = await request(buildApp({ ...OPCIONES_NORMALES, tokenAcceso: 5 as unknown as string }, INICIO)).post('/entrar');

        expect(res.body).toEqual({ error: 'TypeError' });
    });

    it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])('rechaza el id de sesión %s sin dejar cookies a medias', async (sesionId) => {
        const res = await request(buildApp({ ...OPCIONES_NORMALES, sesionId }, INICIO)).post('/entrar');

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'RangeError' });
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    it.each([new Date('no es una fecha'), '2026-12-05' as unknown as Date, undefined as unknown as Date])(
        'rechaza un vencimiento que no es una fecha válida (%s)',
        async (venceEn) => {
            const res = await request(buildApp({ ...OPCIONES_NORMALES, venceEn }, INICIO)).post('/entrar');

            expect(res.status).toBe(400);
            expect(res.body).toEqual({ error: 'RangeError' });
            expect(res.headers['set-cookie']).toBeUndefined();
        },
    );

    it.each([new Date(Number.NaN), null as unknown as Date, 5 as unknown as Date, 'x' as unknown as Date])(
        'rechaza una hora actual que no es una fecha válida (%s) sin dejar cookies a medias',
        async (ahora) => {
            const res = await request(buildApp(OPCIONES_NORMALES, ahora)).post('/entrar');

            expect(res.status).toBe(400);
            expect(res.body).toEqual({ error: 'RangeError' });
            expect(res.headers['set-cookie']).toBeUndefined();
        },
    );

    it('usa la hora del servidor cuando no se le da una', async () => {
        const venceEn = new Date(Date.now() + 2 * HORA * 1000);
        const { porNombre } = readCookies(await request(buildApp({ ...OPCIONES_NORMALES, venceEn })).post('/entrar'));
        const segundos = Number(porNombre[COOKIE_TOKEN_RENOVACION]!.atributos.get('max-age'));

        expect(segundos).toBeGreaterThan(2 * HORA - 5);
        expect(segundos).toBeLessThanOrEqual(2 * HORA);
    });
});

describe('clearAuthCookies', () => {
    it('vence las tres cookies con la misma ruta con que se entregaron', async () => {
        const { porNombre, todas } = readCookies(await request(buildApp(OPCIONES_NORMALES)).post('/salir'));

        expect(todas).toHaveLength(3);
        for (const cookie of todas) {
            expect(cookie.valor).toBe('');
            expect(new Date(cookie.atributos.get('expires') ?? '').getTime()).toBeLessThan(Date.now());
            expect(cookie.atributos.has('domain')).toBe(false);
        }
        expect(porNombre[COOKIE_TOKEN_ACCESO]!.atributos.get('path')).toBe('/api');
        expect(porNombre[COOKIE_TOKEN_RENOVACION]!.atributos.get('path')).toBe('/api/v1/auth');
        expect(porNombre[COOKIE_TOKEN_CSRF]!.atributos.get('path')).toBe('/');
    });

    it('mantiene los atributos de seguridad: Secure, SameSite=Strict y HttpOnly salvo en la anti-CSRF', async () => {
        const { porNombre, todas } = readCookies(await request(buildApp(OPCIONES_NORMALES)).post('/salir'));

        for (const cookie of todas) {
            expect(cookie.atributos.has('secure')).toBe(true);
            expect(cookie.atributos.get('samesite')).toBe('Strict');
        }
        expect(porNombre[COOKIE_TOKEN_ACCESO]!.atributos.has('httponly')).toBe(true);
        expect(porNombre[COOKIE_TOKEN_RENOVACION]!.atributos.has('httponly')).toBe(true);
        expect(porNombre[COOKIE_TOKEN_CSRF]!.atributos.has('httponly')).toBe(false);
    });

    it('no falla ni cambia aunque la petición no traiga ninguna cookie, y con ellas da lo mismo', async () => {
        const app = buildApp(OPCIONES_NORMALES);
        const sin = await request(app).post('/salir');
        const con = await request(app)
            .post('/salir')
            .set('Cookie', [`${COOKIE_TOKEN_ACCESO}=x`, `${COOKIE_TOKEN_RENOVACION}=y`, `${COOKIE_TOKEN_CSRF}=z`]);

        expect(sin.status).toBe(204);
        expect(con.status).toBe(204);
        expect(readCookies(con).todas.map((c) => c.cruda)).toEqual(readCookies(sin).todas.map((c) => c.cruda));
    });
});
