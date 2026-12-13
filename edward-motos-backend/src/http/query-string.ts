import { parse, type ParsedUrlQuery } from 'node:querystring';

/**
 * Analiza la query string de una petición. Es el analizador `simple` de Express (`node:querystring`) sin su tope
 * de 1000 pares: con el tope, lo que venía después se descartaba en silencio y un parámetro desconocido o inválido
 * esquivaba la validación. El tamaño de la dirección ya lo limita Node (16 KB de cabeceras).
 *
 * @param consulta - Query string sin el `?`; `null` o `undefined` si la petición no trae.
 * @returns Un valor por cada clave, o un arreglo si la clave se repite. El objeto no tiene prototipo.
 */
export function parseQueryString(consulta: string | null | undefined): ParsedUrlQuery {
    return parse(consulta ?? '', '&', '=', { maxKeys: 0 });
}
