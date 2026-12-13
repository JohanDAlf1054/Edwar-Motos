import { describe, expect, it } from 'vitest';
import { normalizeSearchText } from '../busqueda.js';

describe('normalizeSearchText', () => {
    it.each([
        ['Recepción Técnica', 'recepcion tecnica'],
        ['PÉREZ', 'perez'],
        ['pingüino', 'pinguino'],
        ['Año', 'ano'],
        ['ÁÉÍÓÚ ÜÑ', 'aeiou un'],
        ['áéíóúüñ', 'aeiouun'],
        ['OS-2026-0012', 'os-2026-0012'],
    ])('normaliza «%s» como «%s»', (entrada, esperado) => {
        expect(normalizeSearchText(entrada)).toBe(esperado);
    });

    it('trata igual la tilde compuesta y la descompuesta', () => {
        expect(normalizeSearchText('café')).toBe('cafe');
        expect(normalizeSearchText('café')).toBe('cafe');
    });

    it('deja igual un texto que ya está normalizado', () => {
        expect(normalizeSearchText('cambio de aceite')).toBe('cambio de aceite');
    });

    it('devuelve una cadena vacía para una cadena vacía', () => {
        expect(normalizeSearchText('')).toBe('');
    });

    it('conserva los espacios tal como llegan', () => {
        expect(normalizeSearchText('  Ana   Pérez ')).toBe('  ana   perez ');
    });

    it('no rompe un texto con caracteres fuera del español', () => {
        expect(normalizeSearchText('Łódź 東京 😀')).toBe('łodz 東京 😀');
    });
});
