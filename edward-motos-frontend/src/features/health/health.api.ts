import { healthReportSchema, type HealthReport } from '@edwar-motos/shared'

/** Milisegundos que se espera la consulta completa (respuesta y lectura del cuerpo) antes de darla por fallida. */
export const HEALTH_TIMEOUT_MS = 10_000

/**
 * Indica si un valor capturado en un `catch` es un error con un nombre dado. Se compara por nombre
 * y no con `instanceof DOMException`, porque el constructor cambia según el entorno (navegador,
 * Node, jsdom) y el nombre es lo que fija la especificación.
 *
 * @param error - Valor capturado en un `catch`.
 * @param name - Nombre esperado (`AbortError` o `TimeoutError`).
 * @returns `true` si `error` es un objeto cuyo `name` coincide.
 */
function hasErrorName(error: unknown, name: string): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === name
}

/**
 * Indica si un error es la cancelación de una petición (`AbortError`).
 *
 * @param error - Valor capturado en un `catch`.
 * @returns `true` si el error se llama `AbortError`.
 */
function isAbortError(error: unknown): boolean {
  return hasErrorName(error, 'AbortError')
}

/**
 * Indica si un error es el vencimiento del tiempo límite de la consulta (`TimeoutError`).
 *
 * @param error - Valor capturado en un `catch`.
 * @returns `true` si el error se llama `TimeoutError`.
 */
function isTimeoutError(error: unknown): boolean {
  return hasErrorName(error, 'TimeoutError')
}

/**
 * Convierte un error de `fetch` o de la lectura del cuerpo en el que se muestra a la persona.
 *
 * @param error - Valor capturado en un `catch`.
 * @returns El mismo `AbortError` si la petición se canceló a propósito; si no, un `Error` con un
 * mensaje en español (distinto para el tiempo límite) y el original en `cause`.
 */
function toRequestError(error: unknown): unknown {
  if (isAbortError(error)) return error
  const message = isTimeoutError(error) ? 'La API no respondió a tiempo.' : 'No se pudo contactar con la API.'
  return new Error(message, { cause: error })
}

/**
 * Consulta `GET /api/health` y devuelve el informe de salud de la API.
 *
 * Un 503 no es un fallo de red: la API lo usa para informar que PostgreSQL o MongoDB no
 * responden y envía el informe completo, así que el cuerpo se lee y se valida sea cual sea
 * el estado HTTP. La consulta tiene un tiempo límite que cubre también la lectura del cuerpo.
 *
 * @param signal - Señal para cancelar la petición (TanStack Query la entrega al desmontar).
 * @param timeoutMs - Milisegundos que se espera la consulta completa; `HEALTH_TIMEOUT_MS` por defecto.
 * @returns El informe validado, con `estado: 'error'` si algún servicio falló.
 * @throws {Error} Si no hay respuesta de la API, si la API no responde a tiempo, si el cuerpo no es
 * JSON (por ejemplo, el proxy responde 500 sin cuerpo cuando la API está apagada) o si no tiene la
 * forma de un informe.
 * @throws {DOMException} `AbortError`, sin modificar, si la petición se cancela con `signal`,
 * ya sea al esperar la respuesta o al leer su cuerpo.
 */
export async function fetchHealth(signal?: AbortSignal, timeoutMs = HEALTH_TIMEOUT_MS): Promise<HealthReport> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout

  let response: Response
  try {
    response = await fetch('/api/health', { signal: requestSignal })
  } catch (error) {
    throw toRequestError(error)
  }

  let body: unknown
  try {
    body = await response.json()
  } catch (error) {
    // Sin cuerpo JSON no hay informe: es lo que devuelve el proxy (500/502) con la API apagada
    throw toRequestError(error)
  }

  const result = healthReportSchema.safeParse(body)
  if (!result.success) {
    throw new Error('La respuesta de la API no tiene el formato de un informe de salud.')
  }
  return result.data
}
