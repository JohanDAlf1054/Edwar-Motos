import type {
  EstadoOrden,
  EstadoProcedimiento,
  OrdenDetalle,
  OrdenEntrada,
  OrdenResumen,
  PaginaListado,
  ProcedimientoCatalogo,
  TecnicoResumen,
} from '@edwar-motos/shared'
import { apiRequest } from '@/lib/api.ts'

/** Filtros del listado de órdenes. */
export interface FiltrosOrdenes {
  pagina: number
  tamano: number
  busqueda?: string
  estados?: EstadoOrden[]
  clienteId?: number
  vehiculoId?: number
  marcaId?: number
  mias?: boolean
  desde?: string
  hasta?: string
}

/**
 * Consulta una página del listado de órdenes.
 *
 * @param filtros - Página, tamaño y filtros.
 * @returns La página.
 */
export function fetchOrders(filtros: FiltrosOrdenes): Promise<PaginaListado<OrdenResumen>> {
  return apiRequest('/ordenes', {
    query: { ...filtros, estados: filtros.estados?.join(','), mias: filtros.mias ? 'true' : undefined },
  })
}

/**
 * Consulta el detalle de una orden.
 *
 * @param numero - Número `OS-AAAA-NNNN`.
 * @returns El detalle.
 */
export function fetchOrder(numero: string): Promise<OrdenDetalle> {
  return apiRequest(`/ordenes/${numero}`)
}

/**
 * Registra una orden.
 *
 * @param datos - Datos de la orden.
 * @returns El detalle de la orden creada.
 */
export function createOrder(datos: OrdenEntrada): Promise<OrdenDetalle> {
  return apiRequest('/ordenes', { method: 'POST', body: datos })
}

/**
 * Edita los datos de una orden abierta.
 *
 * @param numero - Número de la orden.
 * @param datos - Kilometraje, técnico, abono y procedimientos.
 * @returns El detalle actualizado.
 */
export function updateOrder(numero: string, datos: Omit<OrdenEntrada, 'clienteId' | 'vehiculoId'>): Promise<OrdenDetalle> {
  return apiRequest(`/ordenes/${numero}`, { method: 'PUT', body: datos })
}

/**
 * Cambia el estado de una orden (salvo cancelar).
 *
 * @param numero - Número de la orden.
 * @param estado - Estado nuevo.
 * @returns El detalle actualizado.
 */
export function changeOrderStatus(numero: string, estado: Exclude<EstadoOrden, 'CANCELADA'>): Promise<OrdenDetalle> {
  return apiRequest(`/ordenes/${numero}/estado`, { method: 'POST', body: { estado } })
}

/**
 * Cancela una orden con su motivo.
 *
 * @param numero - Número de la orden.
 * @param motivo - Motivo obligatorio.
 * @returns El detalle actualizado.
 */
export function cancelOrder(numero: string, motivo: string): Promise<OrdenDetalle> {
  return apiRequest(`/ordenes/${numero}/cancelar`, { method: 'POST', body: { motivo } })
}

/**
 * Cambia el estado de un procedimiento de la orden.
 *
 * @param numero - Número de la orden.
 * @param itemId - Id del procedimiento en la orden.
 * @param estado - Estado nuevo.
 * @returns El detalle actualizado.
 */
export function changeProcedureStatus(numero: string, itemId: string, estado: EstadoProcedimiento): Promise<OrdenDetalle> {
  return apiRequest(`/ordenes/${numero}/procedimientos/${itemId}/estado`, { method: 'POST', body: { estado } })
}

/**
 * Agrega, edita o elimina un repuesto o un cobro de servicio técnico.
 *
 * @param numero - Número de la orden.
 * @param lista - `repuestos` o `cobros`.
 * @param itemId - Id del elemento; sin él se agrega.
 * @param datos - Datos nuevos; `null` elimina.
 * @returns El detalle actualizado.
 */
export function saveOrderValue(
  numero: string,
  lista: 'repuestos' | 'cobros',
  itemId: string | undefined,
  datos: Record<string, unknown> | null,
): Promise<OrdenDetalle> {
  const ruta = `/ordenes/${numero}/${lista}${itemId ? `/${itemId}` : ''}`
  if (datos === null) return apiRequest(ruta, { method: 'DELETE' })
  return apiRequest(ruta, { method: itemId ? 'PUT' : 'POST', body: datos })
}

/**
 * Fija o quita la mano de obra.
 *
 * @param numero - Número de la orden.
 * @param valor - Valor en pesos o `null`.
 * @returns El detalle actualizado.
 */
export function setLaborCost(numero: string, valor: number | null): Promise<OrdenDetalle> {
  return apiRequest(`/ordenes/${numero}/mano-de-obra`, { method: 'PUT', body: { valor } })
}

/**
 * Lista los procedimientos activos del catálogo.
 *
 * @returns Los procedimientos.
 */
export function fetchProcedures(): Promise<ProcedimientoCatalogo[]> {
  return apiRequest('/procedimientos')
}

/**
 * Lista los técnicos que pueden atender órdenes.
 *
 * @returns Los técnicos.
 */
export function fetchTechnicians(): Promise<TecnicoResumen[]> {
  return apiRequest('/tecnicos')
}
