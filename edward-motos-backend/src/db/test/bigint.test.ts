import { describe, expect, it } from 'vitest';
import { bigintToNumber, replaceBigIntInJson } from '../bigint.js';

const MAX = BigInt(Number.MAX_SAFE_INTEGER);

describe('bigintToNumber', () => {
    it('convierte un id habitual a number', () => {
        expect(bigintToNumber(42n)).toBe(42);
    });

    it('convierte cero y negativos dentro del rango', () => {
        expect(bigintToNumber(0n)).toBe(0);
        expect(bigintToNumber(-7n)).toBe(-7);
    });

    it('acepta exactamente los límites del rango seguro', () => {
        expect(bigintToNumber(MAX)).toBe(Number.MAX_SAFE_INTEGER);
        expect(bigintToNumber(-MAX)).toBe(-Number.MAX_SAFE_INTEGER);
    });

    it('lanza RangeError por encima de MAX_SAFE_INTEGER en lugar de redondear', () => {
        expect(() => bigintToNumber(MAX + 1n)).toThrow(RangeError);
    });

    it('lanza RangeError por debajo de -MAX_SAFE_INTEGER', () => {
        expect(() => bigintToNumber(-MAX - 1n)).toThrow(RangeError);
    });
});

describe('replaceBigIntInJson', () => {
    it('serializa los bigint como números, también anidados y en arreglos', () => {
        const json = JSON.stringify({ id: 1n, rol: { id: 2n }, ids: [3n, 4n] }, replaceBigIntInJson);
        expect(json).toBe('{"id":1,"rol":{"id":2},"ids":[3,4]}');
    });

    it('deja sin cambios los valores que no son bigint', () => {
        const valores = { texto: 'OS-2026-0001', numero: 5, nulo: null, activo: true };
        expect(JSON.stringify(valores, replaceBigIntInJson)).toBe(JSON.stringify(valores));
    });

    it('lanza RangeError si un bigint está fuera del rango seguro', () => {
        expect(() => JSON.stringify({ id: MAX + 1n }, replaceBigIntInJson)).toThrow(RangeError);
    });
});
