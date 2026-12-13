import { z } from 'zod';

/** Largo mínimo de una contraseña nueva (RNF04). */
export const LONGITUD_MINIMA_CONTRASENA = 8;

/** Largo máximo de una contraseña nueva. La ERS no lo define: se fijó en HT-04 para acotar la entrada. */
export const LONGITUD_MAXIMA_CONTRASENA = 128;

/**
 * Largo, en unidades UTF-16 del texto tal como llega, a partir del cual una contraseña ya no se normaliza.
 * `normalize` es síncrono y su costo crece con el cuadrado del largo cuando hay muchas marcas combinantes:
 * un cuerpo de 100 kB detiene el proceso más de un segundo. El tope no alcanza a ninguna contraseña
 * válida, porque un carácter se descompone en 4 puntos de código como máximo, de 2 unidades cada uno
 * (128 × 4 × 2 = 1024).
 */
export const UNIDADES_MAXIMAS_PARA_NORMALIZAR = LONGITUD_MAXIMA_CONTRASENA * 8;

/** Reglas de una contraseña nueva, en el orden en que se informan. */
export const REGLAS_CONTRASENA = Object.freeze([
    'LONGITUD_MINIMA',
    'LONGITUD_MAXIMA',
    'MAYUSCULA',
    'NUMERO',
    'SIMBOLO',
    'CARACTERES_VALIDOS',
] as const);
export type ReglaContrasena = (typeof REGLAS_CONTRASENA)[number];

/**
 * Texto de cada regla incumplida. Van escritos aquí, y no con los mensajes de Zod, porque el idioma de
 * Zod solo se configura en la API y la web también los muestra.
 */
export const MENSAJES_REGLA_CONTRASENA = Object.freeze({
    LONGITUD_MINIMA: `La contraseña debe tener al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres.`,
    LONGITUD_MAXIMA: `La contraseña no puede superar los ${LONGITUD_MAXIMA_CONTRASENA} caracteres.`,
    MAYUSCULA: 'La contraseña debe incluir al menos una letra mayúscula.',
    NUMERO: 'La contraseña debe incluir al menos un número.',
    SIMBOLO: 'La contraseña debe incluir al menos un símbolo.',
    CARACTERES_VALIDOS: 'La contraseña contiene caracteres no válidos.',
} as const satisfies Record<ReglaContrasena, string>);

/** Mensaje de una contraseña ausente o que no es un texto. */
export const MENSAJE_CONTRASENA_OBLIGATORIA = 'La contraseña es obligatoria.';

/**
 * Lo que una contraseña no puede contener:
 *
 * - caracteres de control, `\p{Cc}` (nulo, saltos de línea, tabulación...), que no son texto que alguien
 *   escribiría a propósito;
 * - un sustituto UTF-16 sin su pareja (al guardarse se cambia por otro carácter, y dos contraseñas
 *   distintas quedarían iguales; con la bandera `u` una pareja completa no coincide);
 * - U+FFFD, el carácter de reemplazo con el que la API recibe los bytes que no son UTF-8. Por Unicode es
 *   un símbolo, así que sin esto además contaría como tal.
 *
 * Los demás invisibles se admiten: uno de ellos une los emojis compuestos.
 */
const CARACTERES_NO_VALIDOS = /[\p{Cc}\p{Cs}\uFFFD]/u;

/**
 * Devuelve las reglas que no cumple una contraseña nueva (RNF04). Es la única definición de las reglas:
 * la usan `contrasenaNuevaSchema` y quien necesite mostrarlas.
 *
 * Todo se mide sobre la forma Unicode compuesta (NFC), que es con la que la API guarda la contraseña, y
 * el largo se cuenta en puntos de código: un emoji simple cuenta como un carácter. La mayúscula puede ser
 * cualquiera (también «Ñ» o «Á»), el número es de 0 a 9 y el símbolo es un signo de puntuación o un
 * símbolo; el espacio no lo es. Lo que no se admite está en `CARACTERES_NO_VALIDOS`.
 *
 * Un texto de más de `UNIDADES_MAXIMAS_PARA_NORMALIZAR` unidades se evalúa sin normalizar: incumple el
 * máximo de todas formas.
 *
 * @param contrasena - Contraseña en texto plano, tal como la escribió el usuario. No se modifica.
 * @returns Las reglas incumplidas, en el orden de `REGLAS_CONTRASENA`; vacío si las cumple todas.
 */
export function findUnmetPasswordRules(contrasena: string): ReglaContrasena[] {
    const texto = contrasena.length > UNIDADES_MAXIMAS_PARA_NORMALIZAR ? contrasena : contrasena.normalize('NFC');
    const largo = [...texto].length;
    const cumplidas: Record<ReglaContrasena, boolean> = {
        LONGITUD_MINIMA: largo >= LONGITUD_MINIMA_CONTRASENA,
        LONGITUD_MAXIMA: largo <= LONGITUD_MAXIMA_CONTRASENA,
        MAYUSCULA: /\p{Lu}/u.test(texto),
        NUMERO: /[0-9]/.test(texto),
        SIMBOLO: /[\p{P}\p{S}]/u.test(texto),
        CARACTERES_VALIDOS: !CARACTERES_NO_VALIDOS.test(texto),
    };

    return REGLAS_CONTRASENA.filter((regla) => !cumplidas[regla]);
}

/**
 * Contraseña que un usuario establece: al cambiarla, al reemplazar la temporal o al recuperarla (RF14,
 * RF15 y RF18). Produce un problema por cada regla incumplida; en un formulario hace falta
 * `criteriaMode: 'all'` para recibirlos todos.
 *
 * **No sirve para iniciar sesión**, que no exige las reglas.
 *
 * A diferencia de los textos libres, no usa `createTextSchema`: entrega el valor tal como llegó, sin
 * recortarlo ni normalizarlo, porque los espacios forman parte de la contraseña. Lo mismo vale para
 * cualquier otro campo de contraseña (la actual o la del inicio de sesión): si se recortara, no
 * coincidiría con la que se guardó.
 */
export const contrasenaNuevaSchema = z
    .string({ error: MENSAJE_CONTRASENA_OBLIGATORIA })
    .superRefine((contrasena, contexto) => {
        for (const regla of findUnmetPasswordRules(contrasena)) {
            contexto.addIssue({ code: 'custom', message: MENSAJES_REGLA_CONTRASENA[regla] });
        }
    });
export type ContrasenaNueva = z.infer<typeof contrasenaNuevaSchema>;
