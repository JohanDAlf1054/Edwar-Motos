import { perfilPropioSchema, type ClavePermiso, type PerfilPropio, type RespuestaInicioSesion } from '@edwar-motos/shared'
import { apiRequest } from '@/lib/api.ts'

/**
 * Inicia sesión con correo y contraseña; la API deja las cookies de sesión.
 *
 * @param correo - Correo del usuario.
 * @param contrasena - Contraseña.
 * @returns Si debe cambiar la contraseña temporal.
 * @throws {ApiRequestError} Con credenciales incorrectas o la cuenta bloqueada.
 */
export function login(correo: string, contrasena: string): Promise<RespuestaInicioSesion> {
  return apiRequest('/auth/login', { method: 'POST', body: { correo, contrasena } })
}

/**
 * Cierra la sesión actual.
 *
 * @param motivo - Cierre manual o por inactividad.
 * @returns Una promesa que se resuelve al terminar.
 */
export function logout(motivo: 'CIERRE_MANUAL' | 'INACTIVIDAD' = 'CIERRE_MANUAL'): Promise<void> {
  return apiRequest('/auth/logout', { method: 'POST', body: { motivo } })
}

/**
 * Reemplaza la contraseña propia (también la temporal).
 *
 * @param contrasenaNueva - Contraseña nueva.
 * @returns Una promesa que se resuelve al terminar.
 * @throws {ApiRequestError} Si no cumple las reglas.
 */
export function changeOwnPassword(contrasenaNueva: string): Promise<void> {
  return apiRequest('/me/contrasena', { method: 'POST', body: { contrasenaNueva } })
}

/**
 * Consulta el perfil del usuario con sesión y lo valida con el esquema compartido.
 *
 * @returns El usuario, su rol y sus permisos.
 * @throws {ApiRequestError} 401 si no hay sesión.
 */
export async function fetchProfile(): Promise<PerfilPropio> {
  return perfilPropioSchema.parse(await apiRequest('/me'))
}

/**
 * Indica si el perfil tiene un permiso.
 *
 * @param perfil - Perfil del usuario.
 * @param permiso - Clave `MODULO:ACCION`.
 * @returns `true` si lo tiene.
 */
export function hasPermission(perfil: PerfilPropio | undefined, permiso: ClavePermiso): boolean {
  return perfil?.permisos.includes(permiso) ?? false
}
