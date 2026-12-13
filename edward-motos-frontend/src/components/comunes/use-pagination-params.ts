import {
  BUSQUEDA_MAXIMA,
  busquedaSchema,
  calculateTotalPages,
  paginaSchema,
  TAMANO_PAGINA_POR_DEFECTO,
  tamanoConsultaSchema,
  type TamanoPagina,
} from '@edwar-motos/shared'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

export type PaginationParams = {
  pagina: number
  tamano: TamanoPagina
  busqueda: string | undefined
  /** Va a una página; con `replace` no agrega una entrada al historial del navegador. */
  setPage: (pagina: number, opciones?: { replace?: boolean }) => void
  /** Cambia el tamaño de página y vuelve a la primera. */
  setPageSize: (tamano: TamanoPagina) => void
  /**
   * Cambia el texto buscado y vuelve a la primera página; vacío lo quita y lo que pase del máximo se recorta.
   * Un campo que llame mientras se escribe usa `replace`, para no llenar el historial del navegador.
   */
  setSearch: (texto: string, opciones?: { replace?: boolean }) => void
}

/**
 * Lee y escribe en la query string la página, el tamaño y la búsqueda de un listado (RNF19), de modo que
 * recargar o compartir la dirección muestre lo mismo. Cada valor se valida por separado con los esquemas de
 * `@edwar-motos/shared`: uno inválido usa su valor por defecto y nunca llega a la API. Los valores por defecto
 * no se escriben en la dirección.
 *
 * @param opciones.prefix - Distingue las listas de una misma pantalla: con `vehiculos`, las claves son
 *   `vehiculos.pagina`, `vehiculos.tamano` y `vehiculos.busqueda`.
 * @returns Los valores vigentes y las funciones que los cambian.
 */
export function usePaginationParams({ prefix }: { prefix?: string } = {}): PaginationParams {
  const [searchParams, setSearchParams] = useSearchParams()

  /**
   * Arma la clave de un valor en la query string, con el prefijo de la lista si lo hay.
   *
   * @param nombre - `pagina`, `tamano` o `busqueda`.
   * @returns La clave.
   */
  function buildParamKey(nombre: string): string {
    return prefix ? `${prefix}.${nombre}` : nombre
  }

  const pagina = paginaSchema.safeParse(searchParams.get(buildParamKey('pagina')) ?? undefined)
  const tamano = tamanoConsultaSchema.safeParse(searchParams.get(buildParamKey('tamano')) ?? undefined)
  const busqueda = busquedaSchema.safeParse(searchParams.get(buildParamKey('busqueda')) ?? undefined)

  /**
   * Aplica cambios sobre la query string actual, sin tocar las claves de otras listas ni de la pantalla.
   *
   * @param cambios - Valor de cada nombre; `undefined` quita la clave.
   * @param opciones - Opciones de navegación (`replace`).
   */
  function writeParams(cambios: Record<string, string | undefined>, opciones?: { replace?: boolean }) {
    setSearchParams((actuales) => {
      const nuevos = new URLSearchParams(actuales)
      for (const [nombre, valor] of Object.entries(cambios)) {
        if (valor === undefined) {
          nuevos.delete(buildParamKey(nombre))
        } else {
          nuevos.set(buildParamKey(nombre), valor)
        }
      }
      return nuevos
    }, opciones)
  }

  return {
    pagina: pagina.success ? pagina.data : 1,
    tamano: tamano.success ? tamano.data : TAMANO_PAGINA_POR_DEFECTO,
    busqueda: busqueda.success ? busqueda.data : undefined,
    setPage: (nueva, opciones) => writeParams({ pagina: nueva > 1 ? String(nueva) : undefined }, opciones),
    setPageSize: (nuevo) =>
      writeParams({ tamano: nuevo === TAMANO_PAGINA_POR_DEFECTO ? undefined : String(nuevo), pagina: undefined }),
    setSearch: (texto, opciones) => {
      // Se cuentan caracteres, como el esquema: un texto más largo se descartaría al leerlo y no filtraría nada
      const recortado = Array.from(texto.normalize('NFC')).slice(0, BUSQUEDA_MAXIMA).join('')
      writeParams({ busqueda: recortado || undefined, pagina: undefined }, opciones)
    },
  }
}

/** Lo que `useLastPageRedirect` necesita del resultado de `useQuery`: se le puede pasar entero. */
export type ListQueryState = {
  data: { total: number; pagina: number; tamano: number } | undefined
  fetchStatus: 'fetching' | 'paused' | 'idle'
  isError: boolean
}

/**
 * Lleva a la última página cuando la dirección pide una posterior (un enlace viejo, o registros que ya no
 * cumplen el filtro). Reemplaza la entrada del historial.
 *
 * Solo actúa con una respuesta vigente de la página y el tamaño pedidos. TanStack Query entrega primero lo que
 * tiene en caché (o, con `keepPreviousData`, la respuesta anterior) mientras consulta de nuevo: corregir con eso
 * dejaría inalcanzable una página que volvió a existir.
 *
 * @param paginacion - Lo que devuelve `usePaginationParams`.
 * @param consulta - El resultado de `useQuery` del listado.
 */
export function useLastPageRedirect(
  { pagina, tamano, setPage }: Pick<PaginationParams, 'pagina' | 'tamano' | 'setPage'>,
  { data, fetchStatus, isError }: ListQueryState,
): void {
  const esVigente = fetchStatus === 'idle' && !isError && data?.pagina === pagina && data.tamano === tamano
  const ultima = esVigente ? calculateTotalPages(data.total, tamano) : undefined
  const destino = ultima !== undefined && pagina > ultima ? ultima : undefined

  useEffect(() => {
    if (destino !== undefined) {
      setPage(destino, { replace: true })
    }
  }, [destino, setPage])
}

/**
 * Recuerda el total de la última respuesta, para que los controles de paginación sigan en pantalla si falla el
 * cambio de página: TanStack Query no deja datos en una consulta que falló. Con otra búsqueda lo olvida, porque
 * ese total ya no le corresponde.
 *
 * @param total - Total de la respuesta de lo que se está pidiendo (no el de datos anteriores), o `undefined`.
 * @param busqueda - Texto buscado vigente.
 * @returns El total recibido o, si no hay, el último de la misma búsqueda; `undefined` si nunca hubo.
 */
export function useLastKnownTotal(total: number | undefined, busqueda: string | undefined): number | undefined {
  const [ultimo, setUltimo] = useState<{ total: number; busqueda: string | undefined }>()
  // Ajuste de estado durante el dibujado: evita un segundo ciclo con un efecto
  if (total !== undefined && (ultimo?.total !== total || ultimo.busqueda !== busqueda)) {
    setUltimo({ total, busqueda })
  }
  if (total !== undefined) return total
  return ultimo && ultimo.busqueda === busqueda ? ultimo.total : undefined
}
