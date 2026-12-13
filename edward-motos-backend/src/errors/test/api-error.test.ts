import { CODIGOS_ERROR, ESTADO_HTTP_POR_CODIGO } from '@edwar-motos/shared';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api-error.js';

describe('ApiError', () => {
    it.each(CODIGOS_ERROR.filter((codigo) => codigo !== 'VALIDACION'))(
        'deriva el estado HTTP de %s y no lleva errores de campo',
        (codigo) => {
            const error = new ApiError(codigo, 'Mensaje');

            expect(error).toBeInstanceOf(Error);
            expect(error.name).toBe('ApiError');
            expect(error.codigo).toBe(codigo);
            expect(error.estado).toBe(ESTADO_HTTP_POR_CODIGO[codigo]);
            expect(error.message).toBe('Mensaje');
            expect(error.errores).toBeUndefined();
        },
    );

    it('CSRF_INVALIDO responde 403, como SIN_PERMISO, y no lleva errores de campo (HT-11)', () => {
        const error = new ApiError('CSRF_INVALIDO', 'Mensaje');

        expect(error.estado).toBe(403);
        expect(error.errores).toBeUndefined();
        expect(() => new ApiError('CSRF_INVALIDO', 'Mensaje', [{ campo: 'x', mensaje: 'y' }])).toThrow(TypeError);
    });

    it('guarda los errores de campo de VALIDACION', () => {
        const errores = [{ campo: 'placa', mensaje: 'Requerida' }];

        const error = new ApiError('VALIDACION', 'Datos inválidos', errores);

        expect(error.estado).toBe(400);
        expect(error.errores).toEqual(errores);
    });

    it('rechaza VALIDACION sin errores de campo o con la lista vacía', () => {
        expect(() => new ApiError('VALIDACION', 'Datos inválidos')).toThrow(TypeError);
        expect(() => new ApiError('VALIDACION', 'Datos inválidos', [])).toThrow(TypeError);
    });

    it('rechaza errores de campo con un código distinto de VALIDACION', () => {
        expect(() => new ApiError('CONFLICTO', 'Repetido', [{ campo: 'placa', mensaje: 'Repetida' }])).toThrow(TypeError);
    });
});
