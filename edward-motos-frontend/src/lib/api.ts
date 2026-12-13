import { COOKIE_TOKEN_CSRF, ENCABEZADO_CSRF, type ErrorCampo } from '@edwar-motos/shared'

/** Error de una petición a la API, con el cuerpo uniforme `{ codigo, mensaje, errores }`. */
export class ApiRequestError extends Error {
  readonly status: number
  readonly codigo: string
  readonly errores: ErrorCampo[]

  /**
   * Crea el error a partir de la respuesta.
   *
   * @param status - Estado HTTP.
   * @param codigo - Código de error de la API.
   * @param mensaje - Mensaje para mostrar.
   * @param errores - Errores por campo, solo con `VALIDACION`.
   */
  constructor(status: number, codigo: string, mensaje: string, errores: ErrorCampo[] = []) {
    super(mensaje)
    this.status = status
    this.codigo = codigo
    this.errores = errores
  }
}

/** Opciones de una petición. */
export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  query?: Record<string, string | number | boolean | undefined | null>
}

let renovacionEnCurso: Promise<boolean> | null = null

/**
 * Lee el valor de una cookie legible del documento.
 *
 * @param nombre - Nombre de la cookie.
 * @returns El valor, o una cadena vacía si no existe.
 */
function readCookie(nombre: string): string {
  const par = document.cookie.split('; ').find((item) => item.startsWith(`${nombre}=`))
  return par ? decodeURIComponent(par.slice(nombre.length + 1)) : ''
}

/**
 * Construye la URL de la API con los parámetros de consulta que tengan valor.
 *
 * @param path - Ruta bajo `/api/v1`.
 * @param query - Parámetros de consulta.
 * @returns La URL relativa.
 */
function buildApiUrl(path: string, query?: ApiRequestOptions['query']): string {
  const params = new URLSearchParams()
  for (const [clave, valor] of Object.entries(query ?? {})) {
    if (valor !== undefined && valor !== null && valor !== '') params.set(clave, String(valor))
  }
  const texto = params.toString()
  return `/api/v1${path}${texto ? `?${texto}` : ''}`
}

/**
 * Hace la petición HTTP una sola vez, con las cookies y el encabezado anti-CSRF.
 *
 * @param path - Ruta bajo `/api/v1`.
 * @param options - Método, cuerpo y consulta.
 * @returns La respuesta sin procesar.
 */
function sendRequest(path: string, options: ApiRequestOptions): Promise<Response> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {}
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET') headers[ENCABEZADO_CSRF] = readCookie(COOKIE_TOKEN_CSRF)
  return fetch(buildApiUrl(path, options.query), {
    method,
    headers,
    credentials: 'same-origin',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

/**
 * Renueva la sesión con el token de renovación; las peticiones simultáneas comparten una sola renovación.
 *
 * @returns `true` si la sesión se renovó.
 */
export function renewSession(): Promise<boolean> {
  renovacionEnCurso ??= sendRequest('/auth/refresh', { method: 'POST' })
    .then((respuesta) => respuesta.ok)
    .catch(() => false)
    .finally(() => {
      renovacionEnCurso = null
    })
  return renovacionEnCurso
}

/**
 * Llama a la API y devuelve el cuerpo JSON. Ante un 401 renueva la sesión una vez y repite la petición.
 *
 * @param path - Ruta bajo `/api/v1`, por ejemplo `/ordenes`.
 * @param options - Método, cuerpo y consulta.
 * @returns El cuerpo de la respuesta, o `undefined` con 204.
 * @throws {ApiRequestError} Si la API responde con un error o no se puede conectar.
 */
export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  let respuesta: Response
  try {
    respuesta = await sendRequest(path, options)
    if (respuesta.status === 401 && !path.startsWith('/auth/') && (await renewSession())) {
      respuesta = await sendRequest(path, options)
    }
  } catch {
    throw new ApiRequestError(0, 'SIN_CONEXION', 'No se pudo conectar con el servidor. Revisa tu conexión.')
  }
  if (respuesta.status === 204) return undefined as T
  const cuerpo: unknown = await respuesta.json().catch(() => null)
  if (!respuesta.ok) {
    const error = (cuerpo ?? {}) as { codigo?: string; mensaje?: string; errores?: ErrorCampo[] }
    throw new ApiRequestError(
      respuesta.status,
      error.codigo ?? 'ERROR_INTERNO',
      error.mensaje ?? 'Ocurrió un error inesperado.',
      error.errores,
    )
  }
  return cuerpo as T
}

/**
 * Devuelve el mensaje de un error de la API para mostrarlo.
 *
 * @param error - Valor lanzado.
 * @returns El mensaje.
 */
export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Ocurrió un error inesperado.'
}
