import { z } from 'zod';

/**
 * Caracteres que un texto libre no puede contener. Ninguno es texto que el usuario escribiría a
 * propósito, y varios se pierden o se alteran al guardarse:
 *
 * - de control, `\p{Cc}` (U+0000–U+001F y U+007F–U+009F): el byte nulo rompe PostgreSQL y los saltos de línea y
 *   las tabulaciones no tienen sentido en un campo de una línea;
 * - sustitutos sueltos, `\p{Cs}` (un `\ud800` sin su pareja): las bases de datos los cambian por «?» en
 *   silencio, de modo que lo validado y lo guardado dejarían de coincidir, y dos textos distintos
 *   podrían chocar en un índice único;
 * - separadores de línea y de párrafo, `\p{Zl}` y `\p{Zp}` (U+2028 y U+2029);
 * - controles de dirección del texto (U+202A–U+202E y U+2066–U+2069), con los que un texto se muestra
 *   al revés o se suplanta otro, como el de U+202E;
 * - no caracteres, `\p{Noncharacter_Code_Point}` (U+FDD0–U+FDEF y los que terminan en FFFE o FFFF).
 */
const SIN_CARACTERES_PROHIBIDOS =
    /^[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}‪-‮⁦-⁩\p{Noncharacter_Code_Point}]*$/u;

/**
 * Vacío, o con al menos un carácter visible: rechaza un texto hecho solo de caracteres invisibles
 * (ancho cero, U+00AD, U+2800, U+3164, U+FFA0...) que parecería lleno y no mostraría nada. Es el mismo
 * criterio que usa `errorCampoSchema` para `mensaje` y `campo`.
 */
const VACIO_O_CON_TEXTO_VISIBLE = /^$|[^\s­ᅟᅠ᠎​-‍⁠⠀ㅤ﻿ﾠ]/u;

/**
 * Crea el esquema de un texto libre recibido del cliente y lo sanea: recorta los espacios de los
 * extremos, lo normaliza a su forma Unicode compuesta (NFC, para que «café» con la tilde como
 * carácter aparte se guarde y se compare igual que «café») y rechaza, en vez de quitarlos en
 * silencio (cambiaría lo que el usuario escribió), los caracteres de control, los sustitutos sueltos,
 * los separadores de línea y de párrafo, los controles de dirección y los no caracteres, y un texto
 * hecho solo de caracteres invisibles.
 *
 * El largo se mide en unidades UTF-16 sobre el texto ya saneado, no sobre el recibido. Un texto de
 * solo espacios queda vacío, así que con `min` mayor que 0 se rechaza como vacío.
 *
 * @param opciones - Límites de largo del texto saneado.
 * @param opciones.min - Largo mínimo; por defecto 1, es decir, el campo es obligatorio. Con 0 el texto puede quedar vacío.
 * @param opciones.max - Largo máximo; es obligatorio porque no hay un tope que sirva a todos los campos.
 * @returns Un esquema de Zod que devuelve el texto saneado.
 * @throws {RangeError} Si `min` o `max` no son enteros, si `min` es negativo o si `min` es mayor que `max`.
 */
export function createTextSchema({ min = 1, max }: { min?: number; max: number }) {
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || min > max) {
        throw new RangeError('Los límites del texto deben ser enteros, con 0 <= min <= max.');
    }

    return z
        .string()
        .trim()
        .normalize('NFC')
        .min(min)
        .max(max)
        .regex(SIN_CARACTERES_PROHIBIDOS, 'No puede contener caracteres de control ni caracteres no válidos.')
        .regex(VACIO_O_CON_TEXTO_VISIBLE, 'Debe tener texto visible.');
}
