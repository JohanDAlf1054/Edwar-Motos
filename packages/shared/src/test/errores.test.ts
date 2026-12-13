import { describe, expect, it } from 'vitest';
import {
    CODIGOS_ERROR,
    ESTADO_HTTP_POR_CODIGO,
    codigoErrorSchema,
    errorCampoSchema,
    respuestaErrorSchema,
    respuestaErrorSimpleSchema,
    respuestaErrorValidacionSchema,
} from '../errores.js';

const CODIGOS_SIN_VALIDACION = CODIGOS_ERROR.filter((codigo) => codigo !== 'VALIDACION');

// Textos que no muestran nada en pantalla: la web los dibujaría como un error en rojo sin texto
const TEXTOS_INVISIBLES: Array<[string, string]> = [
    ['un espacio', ' '],
    ['varios espacios', '    '],
    ['un salto de línea', '\n'],
    ['una tabulación', '\t'],
    ['un espacio de no separación (NBSP)', String.fromCodePoint(0x00a0)],
    ['un espacio de ancho cero', String.fromCodePoint(0x200b)],
    ['un unificador de palabras', String.fromCodePoint(0x2060)],
    ['la marca de orden de bytes', String.fromCodePoint(0xfeff)],
    ['una mezcla de todos', ` \n\t${String.fromCodePoint(0x00a0, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff)}`],
];

describe('codigoErrorSchema', () => {
    it('acepta los nueve códigos definidos', () => {
        expect(CODIGOS_ERROR).toHaveLength(9);
        for (const codigo of CODIGOS_ERROR) {
            expect(codigoErrorSchema.safeParse(codigo).success).toBe(true);
        }
    });

    it.each(['validacion', 'OTRO', '', null, 400])('rechaza %j', (entrada) => {
        expect(codigoErrorSchema.safeParse(entrada).success).toBe(false);
    });
});

describe('arreglos y objetos exportados', () => {
    it('CODIGOS_ERROR está congelado: no admite agregar códigos en ejecución', () => {
        expect(Object.isFrozen(CODIGOS_ERROR)).toBe(true);
        expect(() => (CODIGOS_ERROR as unknown as string[]).push('HACK')).toThrow(TypeError);
        expect(codigoErrorSchema.safeParse('HACK').success).toBe(false);
    });

    it('ESTADO_HTTP_POR_CODIGO está congelado: no admite cambiar un estado en ejecución', () => {
        const estados = ESTADO_HTTP_POR_CODIGO as unknown as Record<string, number>;

        expect(Object.isFrozen(ESTADO_HTTP_POR_CODIGO)).toBe(true);
        expect(() => {
            estados['VALIDACION'] = 200;
        }).toThrow(TypeError);
        expect(ESTADO_HTTP_POR_CODIGO.VALIDACION).toBe(400);
    });
});

describe('ESTADO_HTTP_POR_CODIGO', () => {
    it('asigna a cada código el estado HTTP de la Tabla 23 de la arquitectura', () => {
        expect(ESTADO_HTTP_POR_CODIGO).toEqual({
            VALIDACION: 400,
            NO_AUTENTICADO: 401,
            SIN_PERMISO: 403,
            CSRF_INVALIDO: 403,
            NO_ENCONTRADO: 404,
            CONFLICTO: 409,
            CUERPO_DEMASIADO_GRANDE: 413,
            TIPO_NO_SOPORTADO: 415,
            ERROR_INTERNO: 500,
        });
    });

    it('tiene una entrada por cada código', () => {
        expect(Object.keys(ESTADO_HTTP_POR_CODIGO).sort()).toEqual([...CODIGOS_ERROR].sort());
    });
});

describe('errorCampoSchema', () => {
    it('acepta un campo con su mensaje', () => {
        expect(errorCampoSchema.safeParse({ campo: 'placa', mensaje: 'La placa no es válida.' }).success).toBe(true);
    });

    it('acepta un campo anidado con índice', () => {
        expect(errorCampoSchema.safeParse({ campo: 'procedimientos.0.nombre', mensaje: 'x' }).success).toBe(true);
    });

    it('acepta texto con espacios alrededor y no lo modifica', () => {
        const entrada = { campo: ' placa ', mensaje: '  Texto con espacios.\n' };
        const resultado = errorCampoSchema.safeParse(entrada);

        expect(resultado.success).toBe(true);
        expect(resultado.data).toEqual(entrada);
    });

    it('acepta un solo carácter visible entre invisibles', () => {
        const entrada = { campo: `${String.fromCodePoint(0x200b)}a ${String.fromCodePoint(0x00a0)}`, mensaje: ' ñ' };

        expect(errorCampoSchema.safeParse(entrada).success).toBe(true);
    });

    it.each(TEXTOS_INVISIBLES)('rechaza un campo que es %s', (_descripcion, texto) => {
        expect(errorCampoSchema.safeParse({ campo: texto, mensaje: 'x' }).success).toBe(false);
    });

    it.each(TEXTOS_INVISIBLES)('rechaza un mensaje que es %s', (_descripcion, texto) => {
        expect(errorCampoSchema.safeParse({ campo: 'placa', mensaje: texto }).success).toBe(false);
    });

    it.each([
        ['sin campo', { mensaje: 'x' }],
        ['sin mensaje', { campo: 'placa' }],
        ['campo vacío', { campo: '', mensaje: 'x' }],
        ['mensaje vacío', { campo: 'placa', mensaje: '' }],
        ['campo que no es texto', { campo: 1, mensaje: 'x' }],
    ])('rechaza un error %s', (_descripcion, entrada) => {
        expect(errorCampoSchema.safeParse(entrada).success).toBe(false);
    });
});

describe('respuestaErrorSchema', () => {
    const validacion = {
        codigo: 'VALIDACION',
        mensaje: 'Hay datos inválidos.',
        errores: [{ campo: 'placa', mensaje: 'La placa no es válida.' }],
    };

    it('acepta el error de validación con la lista de errores por campo', () => {
        expect(respuestaErrorSchema.safeParse(validacion).success).toBe(true);
        expect(respuestaErrorValidacionSchema.safeParse(validacion).success).toBe(true);
    });

    it('acepta varios errores en la lista de validación', () => {
        const entrada = {
            ...validacion,
            errores: [
                { campo: 'placa', mensaje: 'La placa no es válida.' },
                { campo: 'kilometraje', mensaje: 'Debe ser un número entero.' },
            ],
        };
        expect(respuestaErrorSchema.safeParse(entrada).success).toBe(true);
    });

    it.each(CODIGOS_SIN_VALIDACION)('acepta el código %s sin lista de errores', (codigo) => {
        const entrada = { codigo, mensaje: 'Mensaje.' };
        expect(respuestaErrorSchema.safeParse(entrada).success).toBe(true);
        expect(respuestaErrorSimpleSchema.safeParse(entrada).success).toBe(true);
    });

    it('rechaza VALIDACION sin la lista de errores', () => {
        expect(respuestaErrorSchema.safeParse({ codigo: 'VALIDACION', mensaje: 'Datos inválidos.' }).success).toBe(false);
    });

    it('rechaza VALIDACION con la lista de errores vacía', () => {
        expect(respuestaErrorSchema.safeParse({ ...validacion, errores: [] }).success).toBe(false);
    });

    it('rechaza VALIDACION con un error de campo inválido', () => {
        const entrada = { ...validacion, errores: [{ campo: '', mensaje: 'x' }] };
        expect(respuestaErrorSchema.safeParse(entrada).success).toBe(false);
    });

    it.each(CODIGOS_SIN_VALIDACION)('rechaza %s con lista de errores', (codigo) => {
        const entrada = { codigo, mensaje: 'Mensaje.', errores: [{ campo: 'placa', mensaje: 'x' }] };
        expect(respuestaErrorSchema.safeParse(entrada).success).toBe(false);
    });

    it.each(CODIGOS_SIN_VALIDACION)('rechaza %s con la lista de errores vacía', (codigo) => {
        expect(respuestaErrorSchema.safeParse({ codigo, mensaje: 'Mensaje.', errores: [] }).success).toBe(false);
    });

    it.each(TEXTOS_INVISIBLES)('rechaza un mensaje de validación que es %s', (_descripcion, texto) => {
        expect(respuestaErrorSchema.safeParse({ ...validacion, mensaje: texto }).success).toBe(false);
    });

    it.each(TEXTOS_INVISIBLES)('rechaza un error de campo con mensaje que es %s', (_descripcion, texto) => {
        const entrada = { ...validacion, errores: [{ campo: 'placa', mensaje: texto }] };

        expect(respuestaErrorSchema.safeParse(entrada).success).toBe(false);
    });

    it.each(TEXTOS_INVISIBLES)('rechaza un mensaje de %s en un código que no es de validación', (_descripcion, texto) => {
        expect(respuestaErrorSchema.safeParse({ codigo: 'CONFLICTO', mensaje: texto }).success).toBe(false);
    });

    it('rechaza un código desconocido', () => {
        expect(respuestaErrorSchema.safeParse({ codigo: 'OTRO', mensaje: 'Mensaje.' }).success).toBe(false);
    });

    it.each([
        ['sin mensaje', { codigo: 'CONFLICTO' }],
        ['con mensaje vacío', { codigo: 'CONFLICTO', mensaje: '' }],
        ['sin código', { mensaje: 'Mensaje.' }],
        ['null', null],
        ['una cadena', 'error'],
    ])('rechaza una respuesta %s', (_descripcion, entrada) => {
        expect(respuestaErrorSchema.safeParse(entrada).success).toBe(false);
    });

    it('ignora campos desconocidos, como el estado HTTP que no forma parte del cuerpo', () => {
        const resultado = respuestaErrorSchema.safeParse({ codigo: 'CONFLICTO', mensaje: 'Mensaje.', extra: 1 });
        expect(resultado.success).toBe(true);
    });
});
