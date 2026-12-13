import { calculateTotalPages, TAMANOS_PAGINA, tamanoPaginaSchema, type TamanoPagina } from '@edwar-motos/shared'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

export type PaginationProps = {
  /** Página mostrada, desde 1. */
  pagina: number
  /** Registros por página. */
  tamano: TamanoPagina
  /** Registros que cumplen la búsqueda y los filtros, en todas las páginas. */
  total: number
  /** `true` mientras llega la página pedida y se sigue viendo la anterior. */
  cargando?: boolean
  /** Se llama con la página a la que se quiere ir. */
  onPageChange: (pagina: number) => void
  /** Se llama con el tamaño de página elegido. */
  onPageSizeChange: (tamano: TamanoPagina) => void
}

/** Un botón deshabilitado se ve apagado y no reacciona al puntero, aunque conserve el foco. */
const CLASES_BOTON = 'h-11 px-4 data-disabled:cursor-default data-disabled:opacity-50 data-disabled:hover:bg-background'

/**
 * Controles de paginación de un listado (RNF19): registros por página, «Página N de M», el total, el aviso
 * «Cargando…» y los botones Anterior y Siguiente. No sabe de dónde salen los datos. Los controles miden 44 px
 * de alto para usarse con el dedo y se acomodan en varias líneas en un celular. Un botón deshabilitado sigue
 * pudiendo tener el foco: con el teclado, llegar a la primera o a la última página no lo pierde.
 *
 * @param props - Ver `PaginationProps`.
 * @returns La navegación de paginación.
 */
export function Pagination({
  pagina,
  tamano,
  total,
  cargando = false,
  onPageChange,
  onPageSizeChange,
}: PaginationProps) {
  const selectId = useId()
  const totalPaginas = calculateTotalPages(total, tamano)

  return (
    <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <div className="flex items-center gap-2">
        <label htmlFor={selectId}>Registros por página</label>
        <NativeSelect
          id={selectId}
          className="[&_select]:h-11"
          value={tamano}
          onChange={(event) => onPageSizeChange(tamanoPaginaSchema.parse(Number(event.target.value)))}
        >
          {TAMANOS_PAGINA.map((opcion) => (
            <NativeSelectOption key={opcion} value={opcion}>
              {opcion}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>

      <p className="flex flex-wrap gap-x-2" aria-live="polite">
        <span>
          Página {pagina} de {totalPaginas}
        </span>
        <span className="text-muted-foreground">
          {total} {total === 1 ? 'registro' : 'registros'}
        </span>
        {cargando && <span className="font-medium">Cargando…</span>}
      </p>

      <div className="flex gap-2">
        <Button
          variant="outline"
          className={CLASES_BOTON}
          disabled={pagina <= 1}
          focusableWhenDisabled
          onClick={() => onPageChange(pagina - 1)}
        >
          Anterior
        </Button>
        <Button
          variant="outline"
          className={CLASES_BOTON}
          disabled={pagina >= totalPaginas}
          focusableWhenDisabled
          onClick={() => onPageChange(pagina + 1)}
        >
          Siguiente
        </Button>
      </div>
    </nav>
  )
}
