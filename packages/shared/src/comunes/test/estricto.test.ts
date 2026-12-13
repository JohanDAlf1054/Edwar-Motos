import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createStrictObjectSchema } from '../estricto.js';

describe('createStrictObjectSchema', () => {
    const esquema = createStrictObjectSchema({ nombre: z.string(), edad: z.number().optional() });

    it('acepta un objeto con solo los campos permitidos', () => {
        expect(esquema.parse({ nombre: 'Ana', edad: 3 })).toEqual({ nombre: 'Ana', edad: 3 });
        expect(esquema.parse({ nombre: 'Ana' })).toEqual({ nombre: 'Ana' });
    });

    it('rechaza un campo de más y lo nombra en el error', () => {
        const resultado = esquema.safeParse({ nombre: 'Ana', estado: 'FINALIZADA' });

        expect(resultado.success).toBe(false);
        expect(resultado.error?.issues[0]).toMatchObject({ code: 'unrecognized_keys', keys: ['estado'] });
    });

    it('rechaza todos los campos de más, no solo el primero', () => {
        const resultado = esquema.safeParse({ nombre: 'Ana', estado: 'x', total: 1 });

        expect(resultado.error?.issues[0]).toMatchObject({ keys: ['estado', 'total'] });
    });

    it('sigue validando los tipos de los campos permitidos', () => {
        expect(esquema.safeParse({ nombre: 5 }).success).toBe(false);
    });

    it('rechaza un campo de más en un objeto anidado cuando el anidado también es estricto', () => {
        const conAnidado = createStrictObjectSchema({ vehiculo: createStrictObjectSchema({ placa: z.string() }) });
        const resultado = conAnidado.safeParse({ vehiculo: { placa: 'ABC123', total: 1 } });

        expect(resultado.success).toBe(false);
        expect(resultado.error?.issues[0]?.path).toEqual(['vehiculo']);
        expect(conAnidado.safeParse({ vehiculo: { placa: 'ABC123' } }).success).toBe(true);
    });

    it('rechaza lo que no es un objeto', () => {
        for (const valor of [null, 'texto', 5, [], undefined]) {
            expect(esquema.safeParse(valor).success).toBe(false);
        }
    });
});
