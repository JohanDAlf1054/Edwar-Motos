import type { ClienteEntrada, ClienteResumen, PaginaListado } from '@edwar-motos/shared'
import { apiRequest } from '@/lib/api.ts'

/**
 * Consulta una página de clientes.
 *
 * @param consulta - Página, tamaño, búsqueda y estado.
 * @returns La página.
 */
export function fetchClients(consulta: {
  pagina: number
  tamano: number
  busqueda?: string
  estado?: 'ACTIVO' | 'INACTIVO'
}): Promise<PaginaListado<ClienteResumen>> {
  return apiRequest('/clientes', { query: consulta })
}

/**
 * Consulta un cliente.
 *
 * @param id - Id del cliente.
 * @returns El cliente.
 */
export function fetchClient(id: number): Promise<ClienteResumen> {
  return apiRequest(`/clientes/${id}`)
}

/**
 * Registra o edita un cliente.
 *
 * @param datos - Datos del cliente.
 * @param id - Id para editar; sin él se registra.
 * @returns El cliente guardado.
 */
export function saveClient(datos: ClienteEntrada, id?: number): Promise<ClienteResumen> {
  return apiRequest(id ? `/clientes/${id}` : '/clientes', { method: id ? 'PUT' : 'POST', body: datos })
}

/**
 * Inactiva o reactiva un cliente.
 *
 * @param id - Id del cliente.
 * @param accion - `inactivar` o `reactivar`.
 * @returns El cliente actualizado.
 * @throws {ApiRequestError} `CONFLICTO` si tiene órdenes abiertas.
 */
export function setClientStatus(id: number, accion: 'inactivar' | 'reactivar'): Promise<ClienteResumen> {
  return apiRequest(`/clientes/${id}/${accion}`, { method: 'POST' })
}
