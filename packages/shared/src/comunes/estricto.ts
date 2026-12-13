import { z } from 'zod';

/**
 * Crea el esquema de un objeto estricto: rechaza todo campo que no esté en `forma`, en vez de
 * descartarlo en silencio. Es lo que debe usar el cuerpo, la consulta o los parámetros de toda
 * ruta de la API, para que un campo que el usuario no puede cambiar (`estado`, `total`) produzca
 * un error 400 «Campo no permitido.». Es un atajo de `z.strictObject`: un objeto anidado que
 * también deba ser estricto se declara con este mismo atajo.
 *
 * @param forma - Campos permitidos y el esquema de cada uno.
 * @returns El esquema del objeto estricto.
 */
export function createStrictObjectSchema<Forma extends z.core.$ZodShape>(forma: Forma) {
    return z.strictObject(forma);
}
