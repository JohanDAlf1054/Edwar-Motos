import { describe, expect, it, vi } from 'vitest';
import {
    LONGITUD_MAXIMA_CONTRASENA,
    LONGITUD_MINIMA_CONTRASENA,
    MENSAJE_CONTRASENA_OBLIGATORIA,
    MENSAJES_REGLA_CONTRASENA,
    REGLAS_CONTRASENA,
    UNIDADES_MAXIMAS_PARA_NORMALIZAR,
    contrasenaNuevaSchema,
    findUnmetPasswordRules,
} from '../contrasena.schemas.js';

/** Cumple todas las reglas y mide exactamente el mínimo. */
const VALIDA = 'Abcde1!x';

/**
 * Arma una contraseña que cumple las reglas de composición, con el largo pedido.
 *
 * @param largo - Cantidad de caracteres; al menos 3.
 * @returns La contraseña.
 */
function buildPassword(largo: number): string {
    return 'A1!' + 'x'.repeat(largo - 3);
}

/**
 * Valida un valor con el esquema y devuelve solo los mensajes.
 *
 * @param valor - Valor que llega como contraseña.
 * @returns Los mensajes de los problemas; vacío si se acepta.
 */
function listMessages(valor: unknown): string[] {
    const resultado = contrasenaNuevaSchema.safeParse(valor);
    return resultado.success ? [] : resultado.error.issues.map((problema) => problema.message);
}

describe('findUnmetPasswordRules', () => {
    it('no devuelve reglas para una contraseña que las cumple todas', () => {
        expect(VALIDA).toHaveLength(8);
        expect(findUnmetPasswordRules(VALIDA)).toEqual([]);
    });

    it('exige al menos 8 caracteres', () => {
        expect(LONGITUD_MINIMA_CONTRASENA).toBe(8);
        expect(findUnmetPasswordRules(buildPassword(8))).toEqual([]);
        expect(findUnmetPasswordRules(buildPassword(7))).toEqual(['LONGITUD_MINIMA']);
    });

    it('admite como máximo 128 caracteres', () => {
        expect(LONGITUD_MAXIMA_CONTRASENA).toBe(128);
        expect(findUnmetPasswordRules(buildPassword(128))).toEqual([]);
        expect(findUnmetPasswordRules(buildPassword(129))).toEqual(['LONGITUD_MAXIMA']);
    });

    it('cuenta cada emoji como un carácter y lo da por símbolo', () => {
        // 'A1' más 5 emojis son 7 caracteres, aunque midan 12 unidades UTF-16
        expect(findUnmetPasswordRules('A1' + '😀'.repeat(5))).toEqual(['LONGITUD_MINIMA']);
        expect(findUnmetPasswordRules('A1' + '😀'.repeat(6))).toEqual([]);
        expect(findUnmetPasswordRules('A1' + '😀'.repeat(126))).toEqual([]);
        expect(findUnmetPasswordRules('A1' + '😀'.repeat(127))).toEqual(['LONGITUD_MAXIMA']);
    });

    it('cuenta una letra con la tilde aparte como un solo carácter', () => {
        const descompuesta = 'e\u0301';

        // 7 caracteres compuestos, 8 puntos de código tal como llegan
        expect(findUnmetPasswordRules('A1!xxx' + descompuesta)).toEqual(['LONGITUD_MINIMA']);
        // 128 compuestos, 253 puntos de código tal como llegan
        expect(findUnmetPasswordRules('A1!' + descompuesta.repeat(125))).toEqual([]);
        expect(findUnmetPasswordRules('A1!' + descompuesta.repeat(126))).toEqual(['LONGITUD_MAXIMA']);
    });

    it.each(['Ñ', 'Á', 'É', 'Ü', 'Ω'])('acepta «%s» como única mayúscula', (mayuscula) => {
        expect(findUnmetPasswordRules(`${mayuscula}bcdef1!`)).toEqual([]);
    });

    it('exige una mayúscula', () => {
        expect(findUnmetPasswordRules('abcdef1!')).toEqual(['MAYUSCULA']);
    });

    it('exige un número de 0 a 9', () => {
        expect(findUnmetPasswordRules('Abcdefg!')).toEqual(['NUMERO']);
        // Dígito arábigo-índico y número romano: son números de Unicode, pero no de 0 a 9
        expect(findUnmetPasswordRules('Abcdef!٣')).toEqual(['NUMERO']);
        expect(findUnmetPasswordRules('Abcdef!½')).toEqual(['NUMERO']);
    });

    it.each(['!', '@', '#', '$', '%', '*', '+', '-', '=', '?', '.', '_', '¿', '€', '😀'])(
        'acepta «%s» como símbolo',
        (simbolo) => {
            expect(findUnmetPasswordRules(`Abcdef1${simbolo}`)).toEqual([]);
        },
    );

    it.each([
        ['nulo', 0x00],
        ['salto de línea', 0x0a],
        ['retorno de carro', 0x0d],
        ['tabulación', 0x09],
        ['suprimir (U+007F)', 0x7f],
        ['siguiente línea (U+0085)', 0x85],
    ])('rechaza un carácter de control: %s', (_nombre, codigo) => {
        expect(findUnmetPasswordRules(`Abcde1!${String.fromCharCode(codigo)}`)).toEqual(['CARACTERES_VALIDOS']);
    });

    it('acepta los invisibles que no son de control, como el que une un emoji compuesto', () => {
        const familia = String.fromCodePoint(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
        const anchoCero = String.fromCharCode(0x200b);

        expect(findUnmetPasswordRules(`Abcde1${familia}`)).toEqual([]);
        expect(findUnmetPasswordRules(`Abcde1!${anchoCero}`)).toEqual([]);
    });

    it('no da por símbolo un espacio ni una letra sin mayúsculas', () => {
        expect(findUnmetPasswordRules('Abcdef1 ')).toEqual(['SIMBOLO']);
        expect(findUnmetPasswordRules('Abcdef1\u00a0')).toEqual(['SIMBOLO']);
        expect(findUnmetPasswordRules('Abcdef1中')).toEqual(['SIMBOLO']);
    });

    it('rechaza un sustituto UTF-16 sin su pareja', () => {
        expect(findUnmetPasswordRules('Abcde1!\ud800')).toEqual(['CARACTERES_VALIDOS']);
        expect(findUnmetPasswordRules('Abcde1!\udc00')).toEqual(['CARACTERES_VALIDOS']);
    });

    it('rechaza el carácter de reemplazo U+FFFD, que sustituye a lo que no se pudo leer', () => {
        const reemplazo = String.fromCharCode(0xfffd);

        // Por Unicode es un símbolo: sin esta regla, «Contraseña1» mal codificada se aceptaría
        expect(findUnmetPasswordRules(`Contrase${reemplazo}a1`)).toEqual(['CARACTERES_VALIDOS']);
    });

    it('no exige ninguna minúscula', () => {
        expect(findUnmetPasswordRules('ABCDEF1!')).toEqual([]);
    });

    it('acepta una contraseña válida que, descompuesta, ocupa mucho más que 128', () => {
        // Letra griega que se descompone en 4 puntos de código, el máximo de Unicode
        const descompuesta = String.fromCodePoint(0x1f82).normalize('NFD');
        const contrasena = 'A1!' + descompuesta.repeat(125);

        expect([...contrasena]).toHaveLength(503);
        expect(findUnmetPasswordRules(contrasena)).toEqual([]);
    });

    it('no normaliza un texto desmesurado, que se rechaza igual por el máximo', () => {
        expect(UNIDADES_MAXIMAS_PARA_NORMALIZAR).toBe(1024);
        const normalizar = vi.spyOn(String.prototype, 'normalize');
        try {
            expect(findUnmetPasswordRules(buildPassword(1024))).toEqual(['LONGITUD_MAXIMA']);
            expect(normalizar).toHaveBeenCalledTimes(1);

            normalizar.mockClear();
            expect(findUnmetPasswordRules(buildPassword(1025))).toEqual(['LONGITUD_MAXIMA']);
            expect(normalizar).not.toHaveBeenCalled();
        } finally {
            normalizar.mockRestore();
        }
    });

    it('devuelve las reglas en su orden fijo', () => {
        expect(findUnmetPasswordRules('')).toEqual(['LONGITUD_MINIMA', 'MAYUSCULA', 'NUMERO', 'SIMBOLO']);
        expect(findUnmetPasswordRules('x'.repeat(129) + '\ud800')).toEqual([
            'LONGITUD_MAXIMA',
            'MAYUSCULA',
            'NUMERO',
            'SIMBOLO',
            'CARACTERES_VALIDOS',
        ]);
    });

    it('expone las reglas y sus mensajes congelados', () => {
        expect(Object.isFrozen(REGLAS_CONTRASENA)).toBe(true);
        expect(Object.isFrozen(MENSAJES_REGLA_CONTRASENA)).toBe(true);
        expect(Object.keys(MENSAJES_REGLA_CONTRASENA)).toEqual([...REGLAS_CONTRASENA]);
    });
});

describe('contrasenaNuevaSchema', () => {
    it('acepta una contraseña válida y la entrega sin cambios', () => {
        expect(contrasenaNuevaSchema.parse(VALIDA)).toBe(VALIDA);
    });

    it('no recorta los espacios ni normaliza el valor', () => {
        const conEspaciosYTildeAparte = '  Abcde\u03011!  ';

        expect(contrasenaNuevaSchema.parse(conEspaciosYTildeAparte)).toBe(conEspaciosYTildeAparte);
    });

    it('informa a la vez cada regla incumplida con su mensaje', () => {
        expect(listMessages('abc')).toEqual([
            'La contraseña debe tener al menos 8 caracteres.',
            'La contraseña debe incluir al menos una letra mayúscula.',
            'La contraseña debe incluir al menos un número.',
            'La contraseña debe incluir al menos un símbolo.',
        ]);
    });

    it('informa el máximo y los caracteres no válidos', () => {
        expect(listMessages(buildPassword(129))).toEqual(['La contraseña no puede superar los 128 caracteres.']);
        expect(listMessages('Abcde1!\ud800')).toEqual(['La contraseña contiene caracteres no válidos.']);
    });

    it.each([
        ['ausente', undefined],
        ['nula', null],
        ['un número', 12345678],
        ['un objeto', { $ne: null }],
        ['un arreglo', [VALIDA]],
    ])('pide la contraseña si llega %s', (_caso, valor) => {
        expect(listMessages(valor)).toEqual([MENSAJE_CONTRASENA_OBLIGATORIA]);
        expect(MENSAJE_CONTRASENA_OBLIGATORIA).toBe('La contraseña es obligatoria.');
    });
});
