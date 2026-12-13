import { Pagination } from '@/components/comunes/pagination.tsx'
import {
  useLastKnownTotal,
  useLastPageRedirect,
  usePaginationParams,
} from '@/components/comunes/use-pagination-params.ts'
import { Button } from '@/components/ui/button'
import { useDemoListQuery } from './use-paginacion-demo-query.ts'

/**
 * Pantalla de demostración de la paginación (`/dev/listados`), solo en desarrollo. Muestra una lista simple y
 * los controles comunes; la tabla que pasa a tarjetas llega con HT-10. Si falla el cambio de página, los
 * controles siguen en pantalla para volver o ir a otra.
 *
 * @returns La pantalla, con estados de carga, error, lista vacía y lista con registros.
 */
export function PaginationDemoPage() {
  const paginacion = usePaginationParams()
  const { pagina, tamano, busqueda } = paginacion
  const consulta = useDemoListQuery({ pagina, tamano, busqueda })
  useLastPageRedirect(paginacion, consulta)
  const totalConocido = useLastKnownTotal(consulta.isPlaceholderData ? undefined : consulta.data?.total, busqueda)
  const total = consulta.data?.total ?? totalConocido

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">Demostración de listados</h1>

      {consulta.isError && (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="max-w-full wrap-anywhere text-destructive">
            {consulta.error.message}
          </p>
          <Button variant="outline" className="h-11 px-4" onClick={() => consulta.refetch()}>
            Reintentar
          </Button>
        </div>
      )}

      {consulta.isPending && <p>Cargando…</p>}

      {consulta.data &&
        (consulta.data.total === 0 ? (
          <p>No hay registros.</p>
        ) : (
          <ul aria-label="Registros" className="divide-y rounded-lg border" aria-busy={consulta.isPlaceholderData}>
            {consulta.data.registros.map((registro) => (
              <li key={registro.id} className="px-3 py-2 wrap-anywhere">
                {registro.nombre}
              </li>
            ))}
          </ul>
        ))}

      {total !== undefined && (
        <Pagination
          pagina={pagina}
          tamano={tamano}
          total={total}
          cargando={consulta.isPlaceholderData}
          onPageChange={paginacion.setPage}
          onPageSizeChange={paginacion.setPageSize}
        />
      )}
    </main>
  )
}
