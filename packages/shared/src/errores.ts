import { z } from 'zod';

/**
 * Códigos de error de la API, de la Tabla 23 de la arquitectura. Casi todos son uno por estado HTTP;
 * `CSRF_INVALIDO` comparte el 403 con `SIN_PERMISO` para que la web distinga «tu sesión no vale para esta
 * operación» de «no tienes permiso» (HT-11). Los códigos específicos de cada historia se agregan aquí cuando llegan.
 */
export const CODIGOS_ERROR = Object.freeze([
    'VALIDACION',
    'NO_AUTENTICADO',
    'SIN_PERMISO',
    'CSRF_INVALIDO',
    'NO_ENCONTRADO',
    'CONFLICTO',
    'CUERPO_DEMASIADO_GRANDE',
    'TIPO_NO_SOPORTADO',
    'ERROR_INTERNO',
] as const);
export const codigoErrorSchema = z.enum(CODIGOS_ERROR);
export type CodigoError = z.infer<typeof codigoErrorSchema>;

/**
 * Estado HTTP con el que la API responde cada código de error. Solo se indexa con un código ya
 * validado con `codigoErrorSchema`: con una clave como `constructor` devolvería una función.
 */
export const ESTADO_HTTP_POR_CODIGO = Object.freeze({
    VALIDACION: 400,
    NO_AUTENTICADO: 401,
    SIN_PERMISO: 403,
    CSRF_INVALIDO: 403,
    NO_ENCONTRADO: 404,
    CONFLICTO: 409,
    CUERPO_DEMASIADO_GRANDE: 413,
    TIPO_NO_SOPORTADO: 415,
    ERROR_INTERNO: 500,
} as const satisfies Record<CodigoError, number>);

/**
 * Texto con al menos un carácter visible: rechaza los vacíos y los hechos solo de espacios, saltos
 * de línea o caracteres invisibles (NBSP, espacios de ancho cero, marca de orden de bytes), que la
 * web mostraría como un error en rojo sin texto. No modifica el valor que recibe.
 */
const textoVisibleSchema = z.string().regex(/[^\s\u200B-\u200D\u2060\uFEFF]/, 'Debe tener texto visible.');

/** Error de un campo de un formulario o de una petición. La web lo muestra en rojo debajo del campo. */
export const errorCampoSchema = z.object({
    campo: textoVisibleSchema,
    mensaje: textoVisibleSchema,
});
export type ErrorCampo = z.infer<typeof errorCampoSchema>;

/** Error de validación (400): es el único que lleva la lista `errores`, con al menos un campo. */
export const respuestaErrorValidacionSchema = z.object({
    codigo: z.literal('VALIDACION'),
    mensaje: textoVisibleSchema,
    errores: z.array(errorCampoSchema).min(1),
});
export type RespuestaErrorValidacion = z.infer<typeof respuestaErrorValidacionSchema>;

/** Cualquier otro error: no lleva `errores`. */
export const respuestaErrorSimpleSchema = z.object({
    codigo: codigoErrorSchema.exclude(['VALIDACION']),
    mensaje: textoVisibleSchema,
    errores: z.never().optional(),
});
export type RespuestaErrorSimple = z.infer<typeof respuestaErrorSimpleSchema>;

/** Formato uniforme de toda respuesta de error de la API: `{ codigo, mensaje, errores? }`. */
export const respuestaErrorSchema = z.union([respuestaErrorValidacionSchema, respuestaErrorSimpleSchema]);
export type RespuestaError = z.infer<typeof respuestaErrorSchema>;
