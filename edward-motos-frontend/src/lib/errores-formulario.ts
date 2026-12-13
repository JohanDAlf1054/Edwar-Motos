import type { z } from 'zod'
import { ApiRequestError } from './api.ts'

/** Errores de un formulario por nombre de campo; `_` guarda el error general. */
export type ErroresFormulario = Record<string, string>

/**
 * Valida datos con un esquema de Zod y devuelve los datos o el primer error de cada campo.
 *
 * @param schema - Esquema de `@edwar-motos/shared`.
 * @param datos - Valores del formulario.
 * @param obligatorios - Mensaje de cada campo obligatorio cuando llega vacío.
 * @returns `{ datos }` si son válidos, o `{ errores }`.
 */
export function validateForm<S extends z.ZodType>(
  schema: S,
  datos: unknown,
  obligatorios: Record<string, string> = {},
): { datos: z.infer<S>; errores?: undefined } | { datos?: undefined; errores: ErroresFormulario } {
  const resultado = schema.safeParse(datos)
  if (resultado.success) return { datos: resultado.data }
  const errores: ErroresFormulario = {}
  const valores = (datos ?? {}) as Record<string, unknown>
  for (const issue of resultado.error.issues) {
    const campo = String(issue.path[0] ?? '_')
    const valor = valores[campo]
    const vacio = valor === undefined || valor === null || (typeof valor === 'string' && valor.trim() === '')
    errores[campo] ??= vacio && obligatorios[campo] ? obligatorios[campo] : issue.message
  }
  return { errores }
}

/**
 * Convierte un error de la API en errores por campo; lo que no es de un campo va a `_`.
 *
 * @param error - Valor lanzado por `apiRequest`.
 * @returns Los errores para mostrar.
 */
export function collectApiErrors(error: unknown): ErroresFormulario {
  if (error instanceof ApiRequestError && error.errores.length > 0) {
    const errores: ErroresFormulario = {}
    for (const item of error.errores) errores[item.campo.split('.')[0] ?? '_'] ??= item.mensaje
    return errores
  }
  return { _: error instanceof Error ? error.message : 'Ocurrió un error inesperado.' }
}
