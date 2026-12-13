// Acceso a datos de la demostración de listados, que solo existe en desarrollo. La ruta que pide no existe en la
// API a propósito: sirve para probar la paginación en el navegador, con la respuesta simulada.
import { createPageSchema, respuestaErrorSchema, type TamanoPagina } from '@edwar-motos/shared'
import { z } from 'zod'

/** Registro de la demostración: no es la salida de ninguna ruta real, por eso no vive en el paquete compartido. */
export const demoPageSchema = createPageSchema(z.object({ id: z.number().int().positive(), nombre: z.string() }))
export type DemoPage = z.infer<typeof demoPageSchema>

export type DemoListQuery = { pagina: number; tamano: TamanoPagina; busqueda?: string }

/**
 * Pide una página del listado de demostración.
 *
 * @param consulta - Página, tamaño y búsqueda, ya validados por `usePaginationParams`.
 * @param signal - Señal con la que TanStack Query cancela la petición.
 * @returns La página recibida, validada contra el contrato de un listado.
 * @throws {Error} Si no hay respuesta, si la API responde un error (con su mensaje) o si el cuerpo no cumple el contrato.
 * @throws {DOMException} `AbortError`, sin modificar, si la petición se cancela.
 */
export async function fetchDemoList(consulta: DemoListQuery, signal?: AbortSignal): Promise<DemoPage> {
  const parametros = new URLSearchParams({ pagina: String(consulta.pagina), tamano: String(consulta.tamano) })
  if (consulta.busqueda) {
    parametros.set('busqueda', consulta.busqueda)
  }

  let response: Response
  try {
    response = await fetch(`/api/v1/dev/listados?${parametros}`, { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('No se pudo contactar con la API.', { cause: error })
  }

  const body: unknown = await response.json().catch((error: unknown) => {
    // La cancelación puede llegar mientras se lee el cuerpo; lo demás es un cuerpo que no es JSON
    if (signal?.aborted) throw error
    return undefined
  })
  if (!response.ok) {
    const fallo = respuestaErrorSchema.safeParse(body)
    throw new Error(fallo.success ? fallo.data.mensaje : 'No se pudo consultar el listado.')
  }

  const pagina = demoPageSchema.safeParse(body)
  if (!pagina.success) {
    throw new Error('La respuesta de la API no tiene el formato de un listado.')
  }
  return pagina.data
}
