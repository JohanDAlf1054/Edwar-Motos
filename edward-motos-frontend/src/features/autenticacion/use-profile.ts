import { useQuery } from '@tanstack/react-query'
import { fetchProfile } from './auth.api.ts'

/** Clave de la consulta del perfil propio. */
export const CLAVE_PERFIL = ['perfil'] as const

/**
 * Consulta el perfil del usuario con sesión; sin reintentos, porque un 401 lleva al inicio de sesión.
 *
 * @returns La consulta de TanStack Query.
 */
export function useProfileQuery() {
  return useQuery({ queryKey: CLAVE_PERFIL, queryFn: fetchProfile, retry: false, staleTime: 60_000 })
}
