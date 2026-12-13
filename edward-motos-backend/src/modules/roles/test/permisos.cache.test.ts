import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    createPermissionCache,
    MAX_ENTRADAS_PERMISOS,
    VIDA_MAXIMA_PERMISOS_MS,
    type ValorCargado,
} from '../permisos.cache.js';

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'));
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Crea un cargador falso que cuenta sus llamadas y devuelve siempre el mismo valor.
 *
 * @param valor - Valor que devuelve.
 * @param rolId - Rol con el que se guarda; `null` para que no se guarde.
 * @returns El cargador, un `vi.fn` que se puede inspeccionar.
 */
function createLoader(valor: string, rolId: number | null = 1) {
    return vi.fn((): Promise<ValorCargado<string>> => Promise.resolve({ valor, rolId }));
}

/**
 * Crea una promesa que se resuelve o se rechaza a mano, para ordenar lecturas e invalidaciones.
 *
 * @returns La promesa y sus dos funciones.
 */
function createDeferred<T>() {
    let resolve!: (valor: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe('constantes', () => {
    it('la vida máxima es de 60 segundos y el tope de 1000 usuarios', () => {
        expect(VIDA_MAXIMA_PERMISOS_MS).toBe(60_000);
        expect(MAX_ENTRADAS_PERMISOS).toBe(1000);
    });
});

describe('get', () => {
    it('la primera lectura carga y la segunda sale de la caché', async () => {
        const cache = createPermissionCache<string>();
        const cargar = createLoader('A');

        await expect(cache.get(1, cargar)).resolves.toBe('A');
        await expect(cache.get(1, cargar)).resolves.toBe('A');

        expect(cargar).toHaveBeenCalledTimes(1);
        expect(cache.size()).toBe(1);
    });

    it('los usuarios no se mezclan', async () => {
        const cache = createPermissionCache<string>();

        await expect(cache.get(1, createLoader('A'))).resolves.toBe('A');
        await expect(cache.get(2, createLoader('B'))).resolves.toBe('B');
        await expect(cache.get(1, createLoader('X'))).resolves.toBe('A');
    });

    it('una entrada de 59 999 ms sigue vigente y una de 60 000 ms ya venció', async () => {
        const cache = createPermissionCache<string>();
        const cargar = createLoader('A');
        await cache.get(1, cargar);

        vi.advanceTimersByTime(59_999);
        await cache.get(1, cargar);
        expect(cargar).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(1);
        await cache.get(1, cargar);
        expect(cargar).toHaveBeenCalledTimes(2);
    });

    it('la vida se cuenta desde que empezó la lectura, no desde que terminó', async () => {
        const cache = createPermissionCache<string>();
        const lenta = createDeferred<ValorCargado<string>>();
        const lectura = cache.get(1, () => lenta.promise);

        vi.advanceTimersByTime(30_000);
        lenta.resolve({ valor: 'A', rolId: 1 });
        await lectura;

        vi.advanceTimersByTime(30_000);
        const cargar = createLoader('B');
        await expect(cache.get(1, cargar)).resolves.toBe('B');
    });

    it('usa la vida máxima y el reloj recibidos', async () => {
        let ahora = 1000;
        const cache = createPermissionCache<string>({ vidaMaximaMs: 10, ahora: () => ahora });
        const cargar = createLoader('A');
        await cache.get(1, cargar);

        ahora = 1009;
        await cache.get(1, cargar);
        ahora = 1010;
        await cache.get(1, cargar);

        expect(cargar).toHaveBeenCalledTimes(2);
    });

    it('si el reloj retrocede no se fía de la entrada y vuelve a consultar', async () => {
        let ahora = 5000;
        const cache = createPermissionCache<string>({ ahora: () => ahora });
        const cargar = createLoader('A');
        await cache.get(1, cargar);

        ahora = 1000;
        await cache.get(1, cargar);

        expect(cargar).toHaveBeenCalledTimes(2);
    });

    it('no guarda un valor cargado con rolId null', async () => {
        const cache = createPermissionCache<string>();
        const cargar = createLoader('A', null);

        await cache.get(1, cargar);
        await cache.get(1, cargar);

        expect(cargar).toHaveBeenCalledTimes(2);
        expect(cache.size()).toBe(0);
    });

    it('un cargador que falla propaga el error, no se guarda y la siguiente lectura reintenta', async () => {
        const cache = createPermissionCache<string>();
        const fallido = vi.fn(() => Promise.reject(new Error('PostgreSQL caído')));

        await expect(cache.get(1, fallido)).rejects.toThrow('PostgreSQL caído');
        expect(cache.size()).toBe(0);

        await expect(cache.get(1, createLoader('A'))).resolves.toBe('A');
    });

    it('cien lecturas simultáneas del mismo usuario ejecutan un solo cargador', async () => {
        const cache = createPermissionCache<string>();
        const espera = createDeferred<ValorCargado<string>>();
        const cargar = vi.fn(() => espera.promise);

        const lecturas = Array.from({ length: 100 }, () => cache.get(1, cargar));
        espera.resolve({ valor: 'A', rolId: 1 });

        await expect(Promise.all(lecturas)).resolves.toEqual(Array.from({ length: 100 }, () => 'A'));
        expect(cargar).toHaveBeenCalledTimes(1);
    });

    it('todas las lecturas simultáneas reciben el error si el cargador falla, y la siguiente reintenta', async () => {
        const cache = createPermissionCache<string>();
        const espera = createDeferred<ValorCargado<string>>();
        const cargar = vi.fn(() => espera.promise);

        const lecturas = [cache.get(1, cargar), cache.get(1, cargar), cache.get(1, cargar)];
        const resultados = Promise.allSettled(lecturas);
        espera.reject(new Error('fallo'));

        for (const resultado of await resultados) {
            expect(resultado.status).toBe('rejected');
        }
        expect(cargar).toHaveBeenCalledTimes(1);
        await expect(cache.get(1, createLoader('A'))).resolves.toBe('A');
    });

    it('lecturas simultáneas de usuarios distintos no comparten la consulta', async () => {
        const cache = createPermissionCache<string>();
        const cargarA = createLoader('A');
        const cargarB = createLoader('B');

        await expect(Promise.all([cache.get(1, cargarA), cache.get(2, cargarB)])).resolves.toEqual(['A', 'B']);
        expect(cargarA).toHaveBeenCalledTimes(1);
        expect(cargarB).toHaveBeenCalledTimes(1);
    });
});

describe('tope de entradas', () => {
    it('al llenarse descarta la entrada más antigua', async () => {
        const cache = createPermissionCache<string>({ maxEntradas: 3 });
        for (const id of [1, 2, 3, 4]) {
            await cache.get(id, createLoader(`U${id}`));
        }

        expect(cache.size()).toBe(3);
        const cargarUno = createLoader('nuevo-1');
        await expect(cache.get(1, cargarUno)).resolves.toBe('nuevo-1'); // el 1 se descartó
        const cargarCuatro = createLoader('nuevo-4');
        await expect(cache.get(4, cargarCuatro)).resolves.toBe('U4'); // el 4 sigue
        expect(cargarCuatro).not.toHaveBeenCalled();
    });

    it('volver a guardar al mismo usuario no ocupa un lugar más', async () => {
        const cache = createPermissionCache<string>({ maxEntradas: 2 });
        await cache.get(1, createLoader('A'));
        vi.advanceTimersByTime(VIDA_MAXIMA_PERMISOS_MS);
        await cache.get(1, createLoader('A2'));
        await cache.get(2, createLoader('B'));

        expect(cache.size()).toBe(2);
        await expect(cache.get(1, createLoader('X'))).resolves.toBe('A2');
    });

    it('con el tope por defecto guarda 1000 usuarios y no más', async () => {
        const cache = createPermissionCache<string>();
        for (let id = 1; id <= MAX_ENTRADAS_PERMISOS + 5; id += 1) {
            await cache.get(id, createLoader('A'));
        }

        expect(cache.size()).toBe(MAX_ENTRADAS_PERMISOS);
    });
});

describe('invalidación', () => {
    it('invalidateUser solo descarta al usuario indicado', async () => {
        const cache = createPermissionCache<string>();
        await cache.get(1, createLoader('A', 10));
        await cache.get(2, createLoader('B', 10));

        cache.invalidateUser(1);

        await expect(cache.get(1, createLoader('A2', 10))).resolves.toBe('A2');
        await expect(cache.get(2, createLoader('X', 10))).resolves.toBe('B');
    });

    it('invalidateRole descarta a todos los usuarios del rol y no a los de otros roles', async () => {
        const cache = createPermissionCache<string>();
        await cache.get(1, createLoader('A', 10));
        await cache.get(2, createLoader('B', 10));
        await cache.get(3, createLoader('C', 20));

        cache.invalidateRole(10);

        await expect(cache.get(1, createLoader('A2', 10))).resolves.toBe('A2');
        await expect(cache.get(2, createLoader('B2', 10))).resolves.toBe('B2');
        await expect(cache.get(3, createLoader('X', 20))).resolves.toBe('C');
    });

    it('invalidateAll descarta todo', async () => {
        const cache = createPermissionCache<string>();
        await cache.get(1, createLoader('A'));
        await cache.get(2, createLoader('B'));

        cache.invalidateAll();

        expect(cache.size()).toBe(0);
        await expect(cache.get(1, createLoader('A2'))).resolves.toBe('A2');
    });

    it('invalidar algo que no está guardado no falla', () => {
        const cache = createPermissionCache<string>();

        expect(() => {
            cache.invalidateUser(99);
            cache.invalidateRole(99);
            cache.invalidateAll();
        }).not.toThrow();
    });

    it.each([
        ['invalidateUser', (cache: ReturnType<typeof createPermissionCache<string>>) => cache.invalidateUser(1)],
        ['invalidateRole', (cache: ReturnType<typeof createPermissionCache<string>>) => cache.invalidateRole(10)],
        ['invalidateAll', (cache: ReturnType<typeof createPermissionCache<string>>) => cache.invalidateAll()],
    ])('%s: una lectura que empezó antes y termina después no guarda su resultado', async (_nombre, invalidar) => {
        const cache = createPermissionCache<string>();
        const lenta = createDeferred<ValorCargado<string>>();
        const lectura = cache.get(1, () => lenta.promise);

        invalidar(cache); // el cambio se confirma mientras la lectura sigue en curso
        lenta.resolve({ valor: 'VIEJO', rolId: 10 });

        // La petición que hizo esa lectura usa lo que leyó (es anterior al cambio)
        await expect(lectura).resolves.toBe('VIEJO');
        // ...pero no queda guardado: la siguiente consulta de nuevo
        expect(cache.size()).toBe(0);
        await expect(cache.get(1, createLoader('NUEVO', 10))).resolves.toBe('NUEVO');
    });

    it('una petición posterior a la invalidación no se une a la consulta que ya estaba en vuelo', async () => {
        const cache = createPermissionCache<string>();
        const lenta = createDeferred<ValorCargado<string>>();
        const primera = cache.get(1, () => lenta.promise);

        cache.invalidateUser(1);
        const cargarNueva = createLoader('NUEVO');
        const segunda = cache.get(1, cargarNueva);

        await expect(segunda).resolves.toBe('NUEVO');
        expect(cargarNueva).toHaveBeenCalledTimes(1);
        lenta.resolve({ valor: 'VIEJO', rolId: 1 });
        await expect(primera).resolves.toBe('VIEJO');
        // Lo viejo no pisa lo nuevo
        await expect(cache.get(1, createLoader('X'))).resolves.toBe('NUEVO');
    });

    it('una lectura posterior a la invalidación sí se guarda', async () => {
        const cache = createPermissionCache<string>();
        cache.invalidateAll();

        await cache.get(1, createLoader('A'));

        expect(cache.size()).toBe(1);
    });
});
