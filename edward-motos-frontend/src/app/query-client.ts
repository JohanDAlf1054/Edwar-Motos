import { QueryClient } from '@tanstack/react-query'

/**
 * Crea el cliente de TanStack Query que comparte la caché de toda la web.
 *
 * @returns Un `QueryClient` nuevo con la configuración por defecto de la librería.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient()
}
