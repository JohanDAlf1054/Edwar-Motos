import type { EstadoOrden, EstadoProcedimiento } from '@edwar-motos/shared'

const ZONA = 'America/Bogota'

/** Texto y clase de cada estado de una orden. */
export const ESTADO_ORDEN_UI: Record<EstadoOrden, { texto: string; cls: string }> = {
  RECIBIDA: { texto: 'Recibida', cls: 'st-rec' },
  EN_PROCESO: { texto: 'En proceso', cls: 'st-pro' },
  LISTA_PARA_ENTREGA: { texto: 'Lista para entrega', cls: 'st-lis' },
  FINALIZADA: { texto: 'Finalizada', cls: 'st-fin' },
  CANCELADA: { texto: 'Cancelada', cls: 'st-can' },
}

/** Texto y clase de cada estado de un procedimiento. */
export const ESTADO_PROCEDIMIENTO_UI: Record<EstadoProcedimiento, { texto: string; cls: string }> = {
  SIN_REALIZAR: { texto: 'Sin realizar', cls: 'st-sin' },
  EN_PROCESO: { texto: 'En proceso', cls: 'st-pro' },
  FINALIZADO: { texto: 'Finalizado', cls: 'st-fin' },
}

/**
 * Da el texto de un estado de orden o de procedimiento, como los guarda el historial.
 *
 * @param estado - Valor del ENUM.
 * @returns El texto para mostrar.
 */
export function formatStatus(estado: string): string {
  return (
    ESTADO_ORDEN_UI[estado as EstadoOrden]?.texto ??
    ESTADO_PROCEDIMIENTO_UI[estado as EstadoProcedimiento]?.texto ??
    estado
  )
}

/**
 * Formatea un valor en pesos colombianos enteros, como `$ 136.000`.
 *
 * @param valor - Valor en pesos.
 * @returns El texto con el símbolo y los separadores de miles.
 */
export function formatMoney(valor: number | null | undefined): string {
  const numero = valor ?? 0
  const texto = Math.abs(numero).toLocaleString('es-CO', { maximumFractionDigits: 0 })
  return `${numero < 0 ? '-' : ''}$ ${texto}`
}

/**
 * Formatea un número con separadores de miles, como `18.430`.
 *
 * @param valor - Número.
 * @returns El texto.
 */
export function formatNumber(valor: number): string {
  return valor.toLocaleString('es-CO', { maximumFractionDigits: 0 })
}

/**
 * Formatea una fecha y hora en la zona de Bogotá, como `17/10/2026, 8:42 a. m.`.
 *
 * @param fecha - Fecha ISO.
 * @returns El texto.
 */
export function formatDateTime(fecha: string): string {
  return new Date(fecha).toLocaleString('es-CO', {
    timeZone: ZONA,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

/**
 * Formatea solo la fecha en la zona de Bogotá, como `17/10/2026`.
 *
 * @param fecha - Fecha ISO.
 * @returns El texto.
 */
export function formatDate(fecha: string): string {
  return new Date(fecha).toLocaleDateString('es-CO', { timeZone: ZONA, day: '2-digit', month: '2-digit', year: 'numeric' })
}

/**
 * Devuelve la fecha de hoy en Bogotá como `AAAA-MM-DD`.
 *
 * @param desplazamientoDias - Días que se suman (negativo para restar).
 * @returns La fecha.
 */
export function getBogotaDate(desplazamientoDias = 0): string {
  const fecha = new Date(Date.now() + desplazamientoDias * 86_400_000)
  return fecha.toLocaleDateString('en-CA', { timeZone: ZONA })
}

/**
 * Da las iniciales de un nombre, como `AP` para «Andrés Pérez».
 *
 * @param nombre - Nombre completo.
 * @returns Hasta dos letras en mayúsculas.
 */
export function getInitials(nombre: string): string {
  return nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0]?.toUpperCase() ?? '')
    .join('')
}
