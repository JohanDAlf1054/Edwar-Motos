import { act, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createMemoryRouter, MemoryRouter, useLocation, useNavigate, useNavigationType } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { describe, expect, it } from 'vitest'
import {
  type ListQueryState,
  useLastKnownTotal,
  useLastPageRedirect,
  usePaginationParams,
} from '../use-pagination-params.ts'

type Respuesta = { total: number; pagina: number; tamano: number }

/**
 * Arma el resultado de una consulta que ya terminó bien, o uno distinto si se le indican cambios.
 *
 * @param data - Respuesta del listado, o `undefined` si no hay.
 * @param cambios - Estado de la consulta que se sustituye.
 * @returns El estado que recibe `useLastPageRedirect`.
 */
function buildQueryState(data: Respuesta | undefined, cambios: Partial<ListQueryState> = {}): ListQueryState {
  return { data, fetchStatus: 'idle', isError: false, ...cambios }
}

/**
 * Crea el envoltorio con un enrutador en memoria en la dirección dada.
 *
 * @param direccion - Dirección inicial.
 * @returns El componente envoltorio.
 */
function createWrapper(direccion: string) {
  /**
   * Envuelve el hook en el enrutador en memoria.
   *
   * @param props.children - Lo que se envuelve.
   * @returns El enrutador.
   */
  return function Wrapper({ children }: { children: ReactNode }) {
    return <MemoryRouter initialEntries={['/antes', direccion]}>{children}</MemoryRouter>
  }
}

/**
 * Monta el hook junto con la dirección actual y la forma en que se llegó a ella.
 *
 * @param direccion - Dirección inicial.
 * @param prefix - Prefijo de la lista.
 * @returns El resultado de `renderHook`.
 */
function renderParams(direccion: string, prefix?: string) {
  return renderHook(
    () => ({
      params: usePaginationParams({ prefix }),
      search: decodeURIComponent(useLocation().search),
    }),
    { wrapper: createWrapper(direccion) },
  )
}

/**
 * Monta el hook con la redirección a la última página y una respuesta que se puede cambiar.
 *
 * @param direccion - Dirección inicial.
 * @param consulta - Estado de la consulta del listado al montar.
 * @returns El resultado de `renderHook`.
 */
function renderRedirect(direccion: string, consulta: ListQueryState) {
  return renderHook(
    (actual: ListQueryState) => {
      const params = usePaginationParams()
      useLastPageRedirect(params, actual)
      return {
        params,
        search: useLocation().search,
        tipo: useNavigationType(),
        navigate: useNavigate(),
      }
    },
    { wrapper: createWrapper(direccion), initialProps: consulta },
  )
}

describe('usePaginationParams', () => {
  it('sin parámetros usa la página 1, 10 registros y ninguna búsqueda', () => {
    const { result } = renderParams('/lista')

    expect(result.current.params).toMatchObject({ pagina: 1, tamano: 10, busqueda: undefined })
  })

  it('lee la página, el tamaño y la búsqueda de la dirección', () => {
    const { result } = renderParams('/lista?pagina=3&tamano=15&busqueda=ana')

    expect(result.current.params).toMatchObject({ pagina: 3, tamano: 15, busqueda: 'ana' })
  })

  it.each([
    '/lista?pagina=0&tamano=25',
    '/lista?pagina=-1&tamano=abc',
    '/lista?pagina=1.5&tamano=',
    '/lista?pagina=1000001&tamano=1000',
  ])('usa los valores por defecto con %s', (direccion) => {
    const { result } = renderParams(direccion)

    expect(result.current.params).toMatchObject({ pagina: 1, tamano: 10 })
  })

  it('un valor inválido no afecta a los demás', () => {
    const { result } = renderParams(`/lista?pagina=2&tamano=25&busqueda=${'a'.repeat(101)}`)

    expect(result.current.params).toMatchObject({ pagina: 2, tamano: 10, busqueda: undefined })
  })

  it('cambia de página sin tocar los demás parámetros de la dirección', () => {
    const { result } = renderParams('/lista?tamano=20&otro=x')

    act(() => result.current.params.setPage(2))

    expect(result.current.search).toBe('?tamano=20&otro=x&pagina=2')
  })

  it('no escribe en la dirección los valores por defecto', () => {
    const { result } = renderParams('/lista?pagina=2&tamano=20')

    act(() => result.current.params.setPage(1))
    expect(result.current.search).toBe('?tamano=20')
    act(() => result.current.params.setPageSize(10))
    expect(result.current.search).toBe('')
  })

  it('cambiar el tamaño vuelve a la primera página', () => {
    const { result } = renderParams('/lista?pagina=3')

    act(() => result.current.params.setPageSize(30))

    expect(result.current.search).toBe('?tamano=30')
    expect(result.current.params).toMatchObject({ pagina: 1, tamano: 30 })
  })

  it('cambiar la búsqueda vuelve a la primera página, y vaciarla la quita', () => {
    const { result } = renderParams('/lista?pagina=3')

    act(() => result.current.params.setSearch('rojas'))
    expect(result.current.search).toBe('?busqueda=rojas')
    act(() => result.current.params.setSearch(''))
    expect(result.current.search).toBe('')
  })

  it.each([
    ['letras', 'a'],
    ['emojis', '😀'],
  ])('recorta a 100 caracteres una búsqueda más larga de %s, que así sigue filtrando', (_caso, caracter) => {
    const { result } = renderParams('/lista')

    act(() => result.current.params.setSearch(caracter.repeat(150)))

    expect(result.current.params.busqueda).toBe(caracter.repeat(100))
  })

  it('con «replace», buscar no agrega una entrada al historial', () => {
    const { result } = renderHook(
      () => ({ params: usePaginationParams(), search: useLocation().search, navigate: useNavigate() }),
      { wrapper: createWrapper('/lista') },
    )

    act(() => result.current.params.setSearch('ro', { replace: true }))
    act(() => result.current.params.setSearch('rojas', { replace: true }))
    expect(result.current.search).toBe('?busqueda=rojas')
    // «Atrás» sale de la lista, no pasa por cada letra
    act(() => void result.current.navigate(-1))
    expect(result.current.search).toBe('')
    expect(result.current.params.busqueda).toBeUndefined()
  })

  it('con prefijo pagina una lista sin tocar la otra', () => {
    const { result } = renderParams('/cliente?vehiculos.pagina=2&ordenes.pagina=4&ordenes.tamano=15', 'vehiculos')

    expect(result.current.params).toMatchObject({ pagina: 2, tamano: 10 })
    act(() => result.current.params.setPageSize(20))

    expect(result.current.search).toBe('?ordenes.pagina=4&ordenes.tamano=15&vehiculos.tamano=20')
  })
})

describe('useLastPageRedirect', () => {
  it('lleva a la última página reemplazando la entrada del historial', () => {
    const { result } = renderRedirect('/lista?pagina=9', buildQueryState({ total: 45, pagina: 9, tamano: 10 }))

    expect(result.current.search).toBe('?pagina=5')
    expect(result.current.tipo).toBe('REPLACE')
    // «Atrás» vuelve a la pantalla anterior, no a la página que no existe
    act(() => void result.current.navigate(-1))
    expect(result.current.search).toBe('')
  })

  it('corrige con una sola navegación', async () => {
    /**
     * Pantalla mínima con un listado cuya página 9 no existe.
     *
     * @returns La página vigente.
     */
    function ListProbe() {
      const params = usePaginationParams()
      useLastPageRedirect(params, buildQueryState({ total: 45, pagina: 9, tamano: 10 }))
      return <p>Página {params.pagina}</p>
    }
    const router = createMemoryRouter([{ path: '/lista', element: <ListProbe /> }], {
      initialEntries: ['/lista?pagina=9'],
    })
    const entradas = new Set<string>()
    router.subscribe((estado) => entradas.add(estado.location.key))

    render(<RouterProvider router={router} />)

    expect(await screen.findByText('Página 5')).toBeInTheDocument()
    expect(entradas.size).toBe(1)
  })

  it('sin registros lleva a la primera página', () => {
    const { result } = renderRedirect('/lista?pagina=3', buildQueryState({ total: 0, pagina: 3, tamano: 10 }))

    expect(result.current.search).toBe('')
  })

  const FUERA_DE_RANGO = { total: 5, pagina: 3, tamano: 10 }

  it.each([
    ['todavía no hay respuesta', buildQueryState(undefined)],
    ['la respuesta es de otra página', buildQueryState({ total: 5, pagina: 1, tamano: 10 })],
    ['la respuesta es de otro tamaño', buildQueryState({ total: 5, pagina: 3, tamano: 30 })],
    ['la página existe', buildQueryState({ total: 45, pagina: 3, tamano: 10 })],
    ['la respuesta es de la caché y se está consultando de nuevo', buildQueryState(FUERA_DE_RANGO, { fetchStatus: 'fetching' })],
    ['la consulta quedó en pausa por falta de red', buildQueryState(FUERA_DE_RANGO, { fetchStatus: 'paused' })],
    ['la consulta nueva falló', buildQueryState(FUERA_DE_RANGO, { isError: true })],
  ])('no toca la dirección si %s', (_caso, consulta) => {
    const { result } = renderRedirect('/lista?pagina=3', consulta)

    expect(result.current.search).toBe('?pagina=3')
  })

  it('corrige cuando la respuesta llega después', () => {
    const { result, rerender } = renderRedirect('/lista?pagina=3', buildQueryState(undefined, { fetchStatus: 'fetching' }))

    rerender(buildQueryState({ total: 12, pagina: 3, tamano: 10 }))

    expect(result.current.search).toBe('?pagina=2')
  })

  it('corrige las dos listas de una pantalla aunque ambas estén fuera de rango', () => {
    const { result } = renderHook(
      () => {
        const vehiculos = usePaginationParams({ prefix: 'vehiculos' })
        const ordenes = usePaginationParams({ prefix: 'ordenes' })
        useLastPageRedirect(vehiculos, buildQueryState({ total: 12, pagina: vehiculos.pagina === 9 ? 9 : 0, tamano: 10 }))
        useLastPageRedirect(ordenes, buildQueryState({ total: 25, pagina: ordenes.pagina === 8 ? 8 : 0, tamano: 10 }))
        return { vehiculos, ordenes }
      },
      { wrapper: createWrapper('/cliente?vehiculos.pagina=9&ordenes.pagina=8') },
    )

    expect(result.current.vehiculos.pagina).toBe(2)
    expect(result.current.ordenes.pagina).toBe(3)
  })
})

describe('useLastKnownTotal', () => {
  /**
   * Monta el hook con un total y una búsqueda que se pueden cambiar.
   *
   * @returns El resultado de `renderHook`.
   */
  function renderTotal() {
    return renderHook(
      ({ total, busqueda }: { total?: number; busqueda?: string }) => useLastKnownTotal(total, busqueda),
      { initialProps: {} as { total?: number; busqueda?: string } },
    )
  }

  it('sin ninguna respuesta no hay total', () => {
    expect(renderTotal().result.current).toBeUndefined()
  })

  it('conserva el último total mientras no hay respuesta', () => {
    const { result, rerender } = renderTotal()

    rerender({ total: 45 })
    rerender({})
    expect(result.current).toBe(45)
    rerender({ total: 0 })
    rerender({})
    expect(result.current).toBe(0)
  })

  it('con otra búsqueda olvida el total anterior', () => {
    const { result, rerender } = renderTotal()

    rerender({ total: 45, busqueda: 'ana' })
    rerender({ busqueda: 'rojas' })

    expect(result.current).toBeUndefined()
  })
})
