const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Convierte un id `BIGINT` de PostgreSQL al `number` que se usa en JSON y en MongoDB.
 *
 * @param value - Valor `bigint` devuelto por Prisma.
 * @returns El mismo valor como `number`, sin pérdida de precisión.
 * @throws {RangeError} Si el valor está fuera del rango seguro de `number`
 *   (mayor que `Number.MAX_SAFE_INTEGER` o menor que su negativo), en lugar de redondearlo sin avisar.
 */
export function bigintToNumber(value: bigint): number {
    if (value > MAX_SAFE_BIGINT || value < -MAX_SAFE_BIGINT) {
        throw new RangeError(`El valor ${value} no cabe en un número seguro de JavaScript`);
    }
    return Number(value);
}

/**
 * Replacer de `JSON.stringify` que convierte cada `bigint` a `number` con `bigintToNumber`.
 * Express lo usa en `res.json` mediante `app.set('json replacer', ...)`.
 *
 * @param _key - Clave de la propiedad que se serializa (no se usa).
 * @param value - Valor de la propiedad.
 * @returns El valor convertido a `number` si era `bigint`; si no, el valor sin cambios.
 * @throws {RangeError} Si un `bigint` está fuera del rango seguro de `number`.
 */
export function replaceBigIntInJson(_key: string, value: unknown): unknown {
    return typeof value === 'bigint' ? bigintToNumber(value) : value;
}
