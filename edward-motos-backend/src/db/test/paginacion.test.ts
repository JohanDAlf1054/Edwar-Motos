import { PAGINA_MAXIMA } from '@edwar-motos/shared';
import { describe, expect, it } from 'vitest';
import { buildPage, createNewestFirstOrder, getPageWindow } from '../paginacion.js';

describe('getPageWindow', () => {
    it.each([
        [1, 10, 0],
        [2, 10, 10],
        [5, 10, 40],
        [3, 15, 30],
        [2, 30, 30],
    ] as const)('la página %i de %i salta %i registros', (pagina, tamano, skip) => {
        expect(getPageWindow({ pagina, tamano })).toEqual({ skip, take: tamano });
    });

    it('el mayor salto posible sigue siendo un entero seguro', () => {
        const { skip } = getPageWindow({ pagina: PAGINA_MAXIMA, tamano: 30 });

        expect(skip).toBe(29_999_970);
        expect(Number.isSafeInteger(skip)).toBe(true);
    });
});

describe('buildPage', () => {
    it('arma la respuesta con los registros, el total, la página y el tamaño', () => {
        expect(buildPage([{ id: 1 }], 45, { pagina: 5, tamano: 10 })).toEqual({
            registros: [{ id: 1 }],
            total: 45,
            pagina: 5,
            tamano: 10,
        });
    });

    it('un listado sin registros queda vacío con total 0', () => {
        expect(buildPage([], 0, { pagina: 1, tamano: 10 })).toEqual({ registros: [], total: 0, pagina: 1, tamano: 10 });
    });

    it('no devuelve la búsqueda ni los filtros de la consulta', () => {
        const consulta = { pagina: 1, tamano: 10 as const, busqueda: 'ana', estado: 'ACTIVO' };

        expect(Object.keys(buildPage([], 0, consulta))).toEqual(['registros', 'total', 'pagina', 'tamano']);
    });
});

describe('createNewestFirstOrder', () => {
    it('ordena por fecha de creación y desempata por id, ambos descendentes', () => {
        expect(createNewestFirstOrder()).toEqual([{ fechaCreacion: 'desc' }, { id: 'desc' }]);
    });

    it('entrega un orden nuevo en cada llamada', () => {
        expect(createNewestFirstOrder()).not.toBe(createNewestFirstOrder());
    });
});
