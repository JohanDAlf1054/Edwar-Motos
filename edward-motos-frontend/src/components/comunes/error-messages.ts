import type { FieldError } from 'react-hook-form'

/** Lo que se necesita de un error de React Hook Form, sea de un campo o general (`root`). */
export type ErrorConMensajes = Partial<Pick<FieldError, 'message' | 'types'>>

/**
 * Reúne los mensajes de un error de React Hook Form. Con `criteriaMode: 'all'` (o con varios errores
 * de la API sobre un campo) están en `types`, donde cada valor es un texto o un arreglo de textos;
 * si no hay ninguno, se usa `message`.
 *
 * @param error - Error del campo o error general; `undefined` si no hay.
 * @returns Los textos sin repetir y en el orden en que llegaron; vacío si no hay error o no trae texto.
 */
export function listErrorMessages(error: ErrorConMensajes | undefined): string[] {
  if (!error) return []

  const fromTypes = Object.values(error.types ?? {})
    .flat()
    .filter((message): message is string => typeof message === 'string' && message !== '')
  const messages = fromTypes.length > 0 ? fromTypes : error.message ? [error.message] : []

  return [...new Set(messages)]
}
