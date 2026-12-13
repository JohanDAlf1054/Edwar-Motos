import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { fetchDemoList, type DemoListQuery } from './paginacion-demo.api.ts'

/**
 * Consulta una página del listado de demostración. Es el patrón de los hooks de listado de cada módulo: la
 * consulta completa va en la clave y `keepPreviousData` deja la página anterior a la vista mientras llega la
 * siguiente. No reintenta sola.
 *
 * @param consulta - Página, tamaño y búsqueda vigentes.
 * @returns El resultado de `useQuery`.
 */
export function useDemoListQuery(consulta: DemoListQuery) {
  return useQuery({
    queryKey: ['dev-listados', consulta],
    queryFn: ({ signal }) => fetchDemoList(consulta, signal),
    placeholderData: keepPreviousData,
    retry: false,
  })
}
