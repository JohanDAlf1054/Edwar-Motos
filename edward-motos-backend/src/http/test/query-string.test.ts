import { describe, expect, it } from 'vitest';
import { parseQueryString } from '../query-string.js';

describe('parseQueryString', () => {
    it('lee las claves, decodifica los valores y agrupa las repetidas', () => {
        expect({ ...parseQueryString('pagina=2&busqueda=a%26b+c&x=1&x=2') }).toEqual({
            pagina: '2',
            busqueda: 'a&b c',
            x: ['1', '2'],
        });
    });

    it.each(['', null, undefined])('sin query string (%s) devuelve un objeto vacío', (consulta) => {
        expect(Object.keys(parseQueryString(consulta))).toEqual([]);
    });

    it.each([
        ['pares vacíos', `${'&'.repeat(1000)}tamano=25`],
        ['otros parámetros', `${'a=1&'.repeat(1000)}tamano=25`],
    ])('no descarta lo que viene después de 1000 %s', (_caso, consulta) => {
        expect(parseQueryString(consulta).tamano).toBe('25');
    });

    it('no toca el prototipo con claves como «__proto__»', () => {
        const resultado = parseQueryString('__proto__=x&constructor=y');

        expect(Object.getPrototypeOf(resultado)).toBeFalsy();
        expect(({} as Record<string, unknown>).x).toBeUndefined();
        expect(Object.keys(resultado)).toContain('constructor');
    });
});
