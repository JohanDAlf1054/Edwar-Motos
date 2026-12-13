import { describe, expect, it } from 'vitest';
import { createTextSchema } from '../texto.js';

const esquema = createTextSchema({ max: 10 });

describe('createTextSchema', () => {
    it('devuelve el texto sin cambios si ya está saneado', () => {
        expect(esquema.parse('Yamaha')).toBe('Yamaha');
    });

    it('recorta los espacios de los extremos y conserva los del medio', () => {
        expect(esquema.parse('  Yamaha  ')).toBe('Yamaha');
        expect(esquema.parse(' Ve  ga ')).toBe('Ve  ga');
    });

    it('recorta también los saltos de línea y las tabulaciones de los extremos', () => {
        expect(esquema.parse('\tYamaha\n')).toBe('Yamaha');
    });

    it('normaliza la tilde descompuesta a su forma compuesta', () => {
        const descompuesto = 'café';

        expect(descompuesto).toHaveLength(5);
        expect(esquema.parse(descompuesto)).toBe('café');
        expect(esquema.parse(descompuesto)).toHaveLength(4);
    });

    it('mide el largo sobre el texto ya saneado', () => {
        expect(esquema.safeParse('  1234567890  ').success).toBe(true);
        expect(esquema.safeParse('12345678901').success).toBe(false);
    });

    it.each(['a\u0000b', 'a\u0007b', 'uno\ndos', 'col1\tcol2', 'a\u007Fb', 'a\u0085b'])(
        'rechaza %j por tener caracteres de control',
        (texto) => {
            const resultado = esquema.safeParse(texto);

            expect(resultado.success).toBe(false);
            expect(resultado.error?.issues[0]?.message).toBe('No puede contener caracteres de control ni caracteres no válidos.');
        },
    );

    it.each(['a\ud800b', '\udc00', 'ok\ud83d', '\ud83dok'])('rechaza el sustituto suelto %j', (texto) => {
        const resultado = esquema.safeParse(texto);

        expect(resultado.success).toBe(false);
        expect(resultado.error?.issues[0]?.message).toBe('No puede contener caracteres de control ni caracteres no válidos.');
    });

    it('acepta un carácter fuera del plano básico escrito con su pareja de sustitutos completa', () => {
        expect(esquema.parse('moto😀')).toBe('moto😀');
    });

    it.each([
        ['separador de línea', 'a b'],
        ['separador de párrafo', 'a b'],
        ['inversión de dirección (RLO)', 'a‮b'],
        ['incrustación de dirección', 'a‪b'],
        ['aislamiento de dirección', 'a⁦b'],
        ['no carácter FFFE', 'a￾b'],
        ['no carácter FDD0', 'a﷐b'],
        ['no carácter 1FFFF', 'a\u{1FFFF}b'],
    ])('rechaza %s', (_nombre, texto) => {
        expect(esquema.safeParse(texto).success).toBe(false);
    });

    it('conserva las marcas de dirección que se usan al escribir en árabe o en hebreo (U+200E y U+200F)', () => {
        expect(esquema.parse('a‏b')).toBe('a‏b');
    });

    it.each(['​​', 'ㅤ', '⠀', '­', '⁠', '᠎', ' ​ ㅤ '])(
        'rechaza %j porque no tiene ningún carácter visible',
        (texto) => {
            const resultado = esquema.safeParse(texto);

            expect(resultado.success).toBe(false);
            expect(resultado.error?.issues[0]?.message).toBe('Debe tener texto visible.');
        },
    );

    it('acepta un texto con caracteres invisibles si también tiene uno visible', () => {
        expect(esquema.parse('a​b')).toBe('a​b');
    });

    it('con min 0 acepta el texto vacío pero no uno hecho solo de caracteres invisibles', () => {
        const opcional = createTextSchema({ min: 0, max: 5 });

        expect(opcional.safeParse('').success).toBe(true);
        expect(opcional.safeParse('​').success).toBe(false);
    });

    it('rechaza un byte nulo que quede en los extremos, porque no es un espacio', () => {
        expect(esquema.safeParse('\u0000abc').success).toBe(false);
    });

    it.each(['', '   ', '\n\t '])('rechaza %j como vacío cuando el campo es obligatorio', (texto) => {
        expect(esquema.safeParse(texto).success).toBe(false);
    });

    it('acepta un texto vacío con min 0', () => {
        const opcional = createTextSchema({ min: 0, max: 5 });

        expect(opcional.parse('   ')).toBe('');
    });

    it('respeta los límites min y max, ambos inclusivos', () => {
        const acotado = createTextSchema({ min: 2, max: 4 });

        expect(acotado.safeParse('a').success).toBe(false);
        expect(acotado.parse('ab')).toBe('ab');
        expect(acotado.parse('abcd')).toBe('abcd');
        expect(acotado.safeParse('abcde').success).toBe(false);
    });

    it.each([undefined, null, 5, true, {}, [], { $ne: null }])('rechaza %j porque no es un texto', (valor) => {
        expect(esquema.safeParse(valor).success).toBe(false);
    });

    it.each([
        [{ max: 0.5 }],
        [{ max: Number.NaN }],
        [{ min: -1, max: 5 }],
        [{ min: 1.5, max: 5 }],
        [{ min: 6, max: 5 }],
        [{ max: Number.POSITIVE_INFINITY }],
    ])('lanza RangeError con límites inválidos %j', (opciones) => {
        expect(() => createTextSchema(opciones)).toThrow(RangeError);
    });
});
