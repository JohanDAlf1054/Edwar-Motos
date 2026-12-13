import { z } from 'zod';

/** Texto de dígitos de un entero positivo, sin ceros a la izquierda, signo, decimales ni espacios. */
const TEXTO_DE_ENTERO_POSITIVO = /^[1-9]\d*$/;
const MENSAJE_ID = 'Debe ser un número entero positivo.';

/**
 * Convierte en número el texto de dígitos de un entero positivo (el que llega en un parámetro de la ruta
 * o en la query string: un id, una página o un tamaño de página). Cualquier otro valor, incluidos `""`, `null`, `true`, `"1e3"`, `"0x10"` o `" 5"`,
 * se devuelve igual para que el esquema numérico lo rechace: no se usa `z.coerce`, que convertiría
 * `""` y `null` en 0 y `true` en 1.
 *
 * @param valor - Valor recibido del cliente.
 * @returns El número si es un texto de dígitos de un entero positivo; si no, el mismo valor.
 */
export function parsePositiveIntegerText(valor: unknown): unknown {
    return typeof valor === 'string' && TEXTO_DE_ENTERO_POSITIVO.test(valor) ? Number(valor) : valor;
}

/**
 * Identificador de una fila o de una orden: entero positivo hasta `Number.MAX_SAFE_INTEGER`, que llega
 * como número (cuerpo JSON) o como texto de dígitos (parámetro de la ruta o query string). Los ids
 * `BIGINT` se exponen como número (ver CLAUDE.md), y uno mayor que el rango seguro se rechaza en vez
 * de redondearse: un texto de dígitos demasiado largo pierde precisión al convertirse, pero queda
 * por encima del máximo y también se rechaza.
 */
export const idSchema = z.preprocess(
    parsePositiveIntegerText,
    // `int` de Zod 4 solo acepta enteros seguros (hasta Number.MAX_SAFE_INTEGER), así que no hace falta un `max`
    // aparte: con uno, un id enorme produciría el mismo error dos veces
    z.number({ error: MENSAJE_ID }).int(MENSAJE_ID).positive(MENSAJE_ID),
);
export type Id = z.infer<typeof idSchema>;
