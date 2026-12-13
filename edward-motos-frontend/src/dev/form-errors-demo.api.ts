/** Ruta a la que envía la demostración. No existe en la API a propósito (HT-20). */
export const FORM_ERRORS_DEMO_URL = '/api/v1/dev/formularios'

/** Milisegundos que se espera la respuesta antes de darla por fallida. */
export const FORM_ERRORS_DEMO_TIMEOUT_MS = 10_000

/** Resultado del envío: aceptado, o rechazado con el cuerpo sin validar de la respuesta. */
export type ResultadoEnvio = { aceptado: true } | { aceptado: false; cuerpo: unknown }

/**
 * Envía el formulario de demostración. Nunca lanza: un fallo es un resultado rechazado, para que la
 * pantalla lo muestre con `applyServerErrors`.
 *
 * @param values - Valores del formulario.
 * @returns `aceptado: true` con una respuesta 2xx; si no, el cuerpo de la respuesta, o `undefined`
 * si no hubo respuesta, no llegó a tiempo o el cuerpo no es JSON.
 */
export async function sendFormErrorsDemo(values: Record<string, string>): Promise<ResultadoEnvio> {
  try {
    const response = await fetch(FORM_ERRORS_DEMO_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values),
      signal: AbortSignal.timeout(FORM_ERRORS_DEMO_TIMEOUT_MS),
    })
    if (response.ok) return { aceptado: true }

    return { aceptado: false, cuerpo: await response.json() }
  } catch {
    return { aceptado: false, cuerpo: undefined }
  }
}
