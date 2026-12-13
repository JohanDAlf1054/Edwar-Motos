/**
 * Normaliza un texto para la búsqueda parcial: lo pasa a minúsculas y le quita las tildes, las
 * diéresis y la virgulilla de la `ñ` (queda `n`). Es el equivalente en TypeScript de `f_normalizar`
 * de PostgreSQL (`lower(unaccent(texto))`) para el español, de modo que el texto que la API guarda en
 * MongoDB (`registroEtiquetaBusqueda`, `nombreBusqueda`) se busque igual que el de las columnas
 * `textoBusqueda`. No recorta ni junta espacios: los conserva como llegan.
 *
 * @param texto - Texto que se va a normalizar.
 * @returns El texto en minúsculas y sin marcas diacríticas.
 */
export function normalizeSearchText(texto: string): string {
    return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
