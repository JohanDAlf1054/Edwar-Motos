import { respuestaErrorSchema } from '@edwar-motos/shared'
import type { ErrorOption, FieldPath, FieldValues, UseFormSetError } from 'react-hook-form'

/** Error general cuando no hay respuesta de la API o su cuerpo no tiene el formato de error. */
export const MENSAJE_ENVIO_FALLIDO = 'No se pudo enviar el formulario. Inténtalo de nuevo.'

/**
 * Arma el error de React Hook Form con los mensajes que envió la API sobre un mismo destino.
 *
 * @param messages - Mensajes, al menos uno.
 * @returns El error, con todos los mensajes en `types` para que se muestren juntos.
 */
function createServerError(messages: string[]): ErrorOption {
  return {
    type: 'server',
    message: messages[0],
    types: Object.fromEntries(messages.map((message, index) => [`server${index}`, message])),
  }
}

/**
 * Lleva el rechazo de la API a un formulario (RNF20). Con `VALIDACION`, cada error queda en el campo
 * que indica y el primero de ellos, en el orden de `fields`, recibe el foco; los que no corresponden
 * a ningún campo (`cuerpo`, uno que el formulario no muestra) van al error general `root.server`, que
 * dibuja `FormError`. Con otro código, el mensaje de la respuesta va al error general, y con un cuerpo
 * que no es un error de la API, `MENSAJE_ENVIO_FALLIDO`.
 *
 * @param body - Cuerpo de la respuesta sin validar; `undefined` si no hubo respuesta o no era JSON.
 * @param fields - Campos que el formulario muestra, en su orden en pantalla, con los mismos nombres
 * con puntos que usa la API (`procedimientos.0.id`).
 * @param setError - `setError` del formulario.
 */
export function applyServerErrors<TValues extends FieldValues>(
  body: unknown,
  fields: readonly FieldPath<TValues>[],
  setError: UseFormSetError<TValues>,
): void {
  const result = respuestaErrorSchema.safeParse(body)
  if (!result.success) {
    setError('root.server', createServerError([MENSAJE_ENVIO_FALLIDO]))
    return
  }
  if (result.data.codigo !== 'VALIDACION') {
    setError('root.server', createServerError([result.data.mensaje]))
    return
  }

  const { errores } = result.data
  let shouldFocus = true
  for (const field of fields) {
    const messages = errores.filter(({ campo }) => campo === field).map(({ mensaje }) => mensaje)
    if (messages.length === 0) continue

    setError(field, createServerError(messages), { shouldFocus })
    shouldFocus = false
  }

  const names: readonly string[] = fields
  const unassigned = errores.filter(({ campo }) => !names.includes(campo)).map(({ mensaje }) => mensaje)
  if (unassigned.length > 0) {
    setError('root.server', createServerError(unassigned))
  }
}
