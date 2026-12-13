import { z } from 'zod';
import { clavePermisoSchema } from '../enums.js';

/**
 * Id de una respuesta: un entero positivo como número. No usa `idSchema`, que en la entrada también acepta el
 * texto de dígitos: un `"7"` en una respuesta es un contrato roto que la web debe notar.
 */
const idRespuestaSchema = z.number().int().positive();

/**
 * Respuesta de `GET /api/v1/me` (HT-18): el usuario autenticado, su rol y sus permisos vigentes, con los que
 * la web decide qué menús y botones mostrar. Ocultar una opción nunca reemplaza la verificación del servidor.
 * Los ids son números (los `BIGINT` se exponen como número) y los permisos son claves `MODULO:ACCION` del
 * catálogo, sin repetir. No es estricto en la salida: un campo de más se ignora, para que agregar uno en la
 * API no rompa una web anterior (igual que `healthReportSchema`).
 */
export const perfilPropioSchema = z.object({
    usuario: z.object({
        id: idRespuestaSchema,
        nombre: z.string(),
        correo: z.string(),
        requiereCambioContrasena: z.boolean(),
    }),
    rol: z.object({
        id: idRespuestaSchema,
        nombre: z.string(),
    }),
    permisos: z
        .array(clavePermisoSchema)
        .refine((permisos) => new Set(permisos).size === permisos.length, { message: 'Los permisos no pueden repetirse.' }),
});
export type PerfilPropio = z.infer<typeof perfilPropioSchema>;
