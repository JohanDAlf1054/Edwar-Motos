import { useQuery } from '@tanstack/react-query'
import { fetchHealth } from './health.api.ts'

/**
 * Hook que consulta el informe de salud de la API con TanStack Query.
 *
 * No reintenta solo: con los tres reintentos por defecto la pantalla de «API caída»
 * tardaría varios segundos en aparecer; el reintento lo decide la persona con un botón.
 *
 * @returns El resultado de `useQuery` (`data`, `isPending`, `isError`, `error`, `refetch`…).
 */
export function useHealthQuery() {
  return useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    retry: false,
  })
}
