import { describe, expect, it } from 'vitest';
import { idSchema } from '../identificador.js';

describe('idSchema', () => {
    it.each([
        [15, 15],
        ['15', 15],
        [1, 1],
        ['1', 1],
        [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
        [String(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER],
    ])('acepta %j y devuelve el número %j', (entrada, esperado) => {
        expect(idSchema.parse(entrada)).toBe(esperado);
    });

    it.each([
        0,
        -3,
        1.5,
        '0',
        '-3',
        '1.5',
        '',
        ' ',
        ' 5',
        '5 ',
        '+5',
        '007',
        '1e3',
        '0x10',
        'abc',
        '15abc',
        '１５',
        null,
        undefined,
        true,
        false,
        [],
        [15],
        {},
        { $ne: null },
        Number.NaN,
        Number.POSITIVE_INFINITY,
    ])('rechaza %j', (entrada) => {
        expect(idSchema.safeParse(entrada).success).toBe(false);
    });

    it('rechaza un número y un texto de dígitos por encima del rango seguro, en vez de redondearlos', () => {
        expect(idSchema.safeParse(Number.MAX_SAFE_INTEGER + 1).success).toBe(false);
        expect(idSchema.safeParse(String(Number.MAX_SAFE_INTEGER + 1)).success).toBe(false);
        expect(idSchema.safeParse('9007199254740993').success).toBe(false);
        expect(idSchema.safeParse('99999999999999999999999').success).toBe(false);
    });

    it('un id fuera del rango seguro produce un solo error, no uno repetido', () => {
        expect(idSchema.safeParse(String(Number.MAX_SAFE_INTEGER + 1)).error?.issues).toHaveLength(1);
        expect(idSchema.safeParse('99999999999999999999').error?.issues).toHaveLength(1);
    });

    it('da el mismo mensaje por campo para cualquier fallo', () => {
        for (const entrada of ['abc', -1, 1.5, null, Number.MAX_SAFE_INTEGER + 1]) {
            expect(idSchema.safeParse(entrada).error?.issues[0]?.message).toBe('Debe ser un número entero positivo.');
        }
    });
});
