import type { MarcaResumen, PaginaListado, VehiculoEntrada, VehiculoResumen } from '@edwar-motos/shared'
import { apiRequest } from '@/lib/api.ts'

/**
 * Consulta una página de vehículos.
 *
 * @param consulta - Página, tamaño, búsqueda, marca y cliente.
 * @returns La página.
 */
export function fetchVehicles(consulta: {
  pagina: number
  tamano: number
  busqueda?: string
  marcaId?: number
  clienteId?: number
}): Promise<PaginaListado<VehiculoResumen>> {
  return apiRequest('/vehiculos', { query: consulta })
}

/**
 * Consulta un vehículo, con su orden abierta y su último kilometraje.
 *
 * @param id - Id del vehículo.
 * @returns El vehículo.
 */
export function fetchVehicle(id: number): Promise<VehiculoResumen> {
  return apiRequest(`/vehiculos/${id}`)
}

/**
 * Registra o edita un vehículo.
 *
 * @param datos - Datos del vehículo.
 * @param id - Id para editar; sin él se registra.
 * @returns El vehículo guardado.
 */
export function saveVehicle(datos: VehiculoEntrada, id?: number): Promise<VehiculoResumen> {
  return apiRequest(id ? `/vehiculos/${id}` : '/vehiculos', { method: id ? 'PUT' : 'POST', body: datos })
}

/**
 * Transfiere un vehículo a otro cliente.
 *
 * @param id - Id del vehículo.
 * @param clienteId - Cliente nuevo.
 * @returns El vehículo actualizado.
 */
export function transferVehicle(id: number, clienteId: number): Promise<VehiculoResumen> {
  return apiRequest(`/vehiculos/${id}/transferir`, { method: 'POST', body: { clienteId } })
}

/**
 * Lista las marcas activas.
 *
 * @returns Las marcas.
 */
export function fetchBrands(): Promise<MarcaResumen[]> {
  return apiRequest('/marcas')
}
