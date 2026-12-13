import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
    BUSQUEDA_MAXIMA,
    busquedaSchema,
    calculateTotalPages,
    createListQuerySchema,
    createPageSchema,
    PAGINA_MAXIMA,
    paginaSchema,
    TAMANOS_PAGINA,
    tamanoConsultaSchema,
} from '../paginacion.js';

describe('TAMANOS_PAGINA', () => {
    it('son 10, 15, 20 y 30 y no se pueden modificar', () => {
        expect(TAMANOS_PAGINA).toEqual([10, 15, 20, 30]);
        expect(Object.isFrozen(TAMANOS_PAGINA)).toBe(true);
    });
});

describe('paginaSchema', () => {
    it.each([
        [undefined, 1],
        [1, 1],
        ['7', 7],
        [String(PAGINA_MAXIMA), PAGINA_MAXIMA],
    ])('acepta %j y devuelve %j', (entrada, esperado) => {
        expect(paginaSchema.parse(entrada)).toBe(esperado);
    });

    it.each([0, '0', -1, '-1', 1.5, '1.5', '1e3', '0x10', ' 5', '05', '', 'abc', null, true, ['1', '2'],
        PAGINA_MAXIMA + 1, '99999999999999999999'])('rechaza %j con un solo mensaje', (entrada) => {
        const resultado = paginaSchema.safeParse(entrada);

        expect(resultado.success).toBe(false);
        expect(resultado.error?.issues.map((problema) => problema.message)).toEqual([
            `Debe ser un número entero entre 1 y ${PAGINA_MAXIMA}.`,
        ]);
    });
});

describe('tamanoConsultaSchema', () => {
    it.each([
        [undefined, 10],
        [10, 10],
        ['15', 15],
        ['20', 20],
        ['30', 30],
    ])('acepta %j y devuelve %j', (entrada, esperado) => {
        expect(tamanoConsultaSchema.parse(entrada)).toBe(esperado);
    });

    it.each([0, '25', -10, 1000, '10.0', '', 'diez', null, ['10', '15']])('rechaza %j', (entrada) => {
        const resultado = tamanoConsultaSchema.safeParse(entrada);

        expect(resultado.success).toBe(false);
        expect(resultado.error?.issues[0]?.message).toBe('Debe ser 10, 15, 20 o 30.');
    });
});

describe('busquedaSchema', () => {
    it.each([
        [undefined, undefined],
        ['', undefined],
        ['    ', undefined],
        ['  Rojas  ', 'Rojas'],
        ['a'.repeat(BUSQUEDA_MAXIMA), 'a'.repeat(BUSQUEDA_MAXIMA)],
    ])('acepta %j y devuelve %j', (entrada, esperado) => {
        expect(busquedaSchema.parse(entrada)).toBe(esperado);
    });

    it.each(['a'.repeat(BUSQUEDA_MAXIMA + 1), 'a\u0000b', 'una\nlinea', ['a', 'b'], 5])('rechaza %j', (entrada) => {
        expect(busquedaSchema.safeParse(entrada).success).toBe(false);
    });
});

describe('createListQuerySchema', () => {
    it('sin parámetros pide la página 1 de 10 sin búsqueda', () => {
        expect(createListQuerySchema().parse({})).toEqual({ pagina: 1, tamano: 10 });
    });

    it('rechaza un parámetro desconocido', () => {
        const resultado = createListQuerySchema().safeParse({ limite: '5' });

        expect(resultado.success).toBe(false);
        expect(resultado.error?.issues[0]?.code).toBe('unrecognized_keys');
    });

    it('admite los filtros propios del listado', () => {
        const esquema = createListQuerySchema({ estado: z.enum(['ACTIVO', 'INACTIVO']).optional() });

        expect(esquema.parse({ estado: 'INACTIVO', pagina: '2', tamano: '15', busqueda: 'ana' })).toEqual({
            estado: 'INACTIVO',
            pagina: 2,
            tamano: 15,
            busqueda: 'ana',
        });
        expect(esquema.safeParse({ estado: 'OTRO' }).success).toBe(false);
    });

    it('no deja que un filtro redefina un parámetro común', () => {
        const esquema = createListQuerySchema({ tamano: z.string() });

        expect(esquema.safeParse({ tamano: '25' }).success).toBe(false);
    });

    it('es un objeto estricto, como exige validateRequest', () => {
        expect(createListQuerySchema().def.catchall?._zod.def.type).toBe('never');
    });
});

describe('createPageSchema', () => {
    const esquema = createPageSchema(z.object({ id: z.number() }));

    it('acepta una página de registros e ignora un campo de más', () => {
        const pagina = { registros: [{ id: 1 }], total: 45, pagina: 1, tamano: 10 };

        expect(esquema.parse({ ...pagina, extra: true })).toEqual(pagina);
    });

    it('acepta un listado vacío', () => {
        expect(esquema.safeParse({ registros: [], total: 0, pagina: 1, tamano: 30 }).success).toBe(true);
    });

    it.each([
        { registros: [], total: -1, pagina: 1, tamano: 10 },
        { registros: [], total: 0, pagina: 0, tamano: 10 },
        { registros: [], total: 0, pagina: 1, tamano: '10' },
        { registros: [], total: 0, pagina: 1, tamano: 25 },
        { registros: [{ id: '1' }], total: 1, pagina: 1, tamano: 10 },
        { total: 0, pagina: 1, tamano: 10 },
    ])('rechaza %j', (cuerpo) => {
        expect(esquema.safeParse(cuerpo).success).toBe(false);
    });
});

describe('calculateTotalPages', () => {
    it.each([
        [0, 10, 1],
        [1, 10, 1],
        [10, 10, 1],
        [11, 10, 2],
        [45, 10, 5],
        [45, 30, 2],
        [30, 30, 1],
        [31, 30, 2],
    ])('con %i registros de a %i hay %i páginas', (total, tamano, esperado) => {
        expect(calculateTotalPages(total, tamano)).toBe(esperado);
    });
});
