import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { describe, expect, it, vi } from 'vitest'
import { createQueryClient } from '@/app/query-client.ts'
import { PaginationDemoPage } from '../paginacion-demo-page.tsx'

/**
 * Responde como lo hará un listado de la API con `total` registros numerados del más reciente al más antiguo.
 *
 * @param total - Registros del listado.
 * @param direccion - Dirección pedida a `fetch`.
 * @returns La respuesta 200 con la página que pide la dirección.
 */
function buildResponse(total: number, direccion: string) {
  const parametros = new URL(direccion, 'http://localhost').searchParams
  const pagina = Number(parametros.get('pagina'))
  const tamano = Number(parametros.get('tamano'))
  const registros = Array.from({ length: total }, (_, indice) => ({
    id: total - indice,
    nombre: `Registro ${total - indice}`,
  })).slice((pagina - 1) * tamano, pagina * tamano)
  return new Response(JSON.stringify({ registros, total, pagina, tamano }))
}

/**
 * Sustituye `fetch` por un listado simulado.
 *
 * @param total - Registros del listado.
 * @returns El espía de `fetch`.
 */
function stubList(total: number) {
  const fetchSpy = vi.fn((direccion: string) => Promise.resolve(buildResponse(total, direccion)))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

/**
 * Dibuja la pantalla en la dirección dada.
 *
 * @param direccion - Dirección inicial.
 * @returns El enrutador en memoria.
 */
function renderPage(direccion = '/dev/listados') {
  const router = createMemoryRouter([{ path: '/dev/listados', element: <PaginationDemoPage /> }], {
    initialEntries: [direccion],
  })
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

/**
 * Lee los registros visibles.
 *
 * @returns El texto de cada elemento de la lista, en orden.
 * @throws Si no hay ninguno.
 */
function getListItemTexts() {
  return screen.getAllByRole('listitem').map((item) => item.textContent)
}

/**
 * Pulsa un botón de la paginación.
 *
 * @param nombre - Texto del botón.
 * @returns Una promesa que se resuelve al terminar el clic.
 */
function clickButton(nombre: 'Anterior' | 'Siguiente') {
  return userEvent.click(screen.getByRole('button', { name: nombre }))
}

describe('PaginationDemoPage', () => {
  it('muestra los 10 más recientes y «Página 1 de 5»', async () => {
    stubList(45)
    renderPage()

    expect(await screen.findByText('Página 1 de 5')).toBeInTheDocument()
    expect(getListItemTexts()).toHaveLength(10)
    expect(getListItemTexts()[0]).toBe('Registro 45')
  })

  it('con 30 por página muestra 30 y «Página 1 de 2»', async () => {
    stubList(45)
    renderPage()
    await screen.findByText('Página 1 de 5')

    await userEvent.selectOptions(screen.getByLabelText('Registros por página'), '30')

    await waitFor(() => expect(getListItemTexts()).toHaveLength(30))
    expect(screen.getByText('Página 1 de 2')).toBeInTheDocument()
  })

  it('al cambiar de página pide la siguiente sin dejar la lista en blanco', async () => {
    stubList(45)
    renderPage()
    await screen.findByText('Página 1 de 5')
    // La siguiente respuesta queda pendiente: se comprueba lo que se ve mientras tanto
    let resolveResponse: (respuesta: Response) => void = () => {}
    const pendiente = new Promise<Response>((resolve) => (resolveResponse = resolve))
    const fetchSpy = vi.fn().mockReturnValue(pendiente)
    vi.stubGlobal('fetch', fetchSpy)

    await userEvent.click(screen.getByRole('button', { name: 'Siguiente' }))

    expect(screen.getByText('Página 2 de 5')).toBeInTheDocument()
    expect(getListItemTexts()[0]).toBe('Registro 45')
    expect(screen.getByRole('list', { name: 'Registros' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText('Cargando…')).toBeInTheDocument()

    resolveResponse(buildResponse(45, fetchSpy.mock.calls[0][0]))
    await waitFor(() => expect(getListItemTexts()[0]).toBe('Registro 35'))
    expect(screen.queryByText('Cargando…')).not.toBeInTheDocument()
  })

  it('si falla el cambio de página deja los controles para volver, sin perder el foco', async () => {
    stubList(45)
    const router = renderPage()
    await screen.findByText('Página 1 de 5')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fallo de red')))

    await clickButton('Siguiente')

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo contactar con la API.')
    expect(screen.getByText('Página 2 de 5')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Registros' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Siguiente' })).toHaveFocus()

    stubList(45)
    await clickButton('Anterior')
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(getListItemTexts()[0]).toBe('Registro 45')
    expect(router.state.location.search).toBe('')
  })

  it('con una página fuera de rango en la dirección muestra la última', async () => {
    stubList(45)
    const router = renderPage('/dev/listados?pagina=99')

    expect(await screen.findByText('Registro 1')).toBeInTheDocument()
    expect(screen.getByText('Página 5 de 5')).toBeInTheDocument()
    expect(router.state.location.search).toBe('?pagina=5')
  })

  it('una respuesta vieja de la caché no impide llegar a una página que volvió a existir', async () => {
    stubList(40)
    const router = renderPage('/dev/listados?pagina=5')
    await screen.findByText('Página 4 de 4')
    // Se crean 5 registros: la página 5 existe de nuevo, pero la caché guarda la respuesta que decía que no
    stubList(45)
    await clickButton('Anterior')
    await screen.findByText('Página 3 de 5')
    await clickButton('Siguiente')
    await screen.findByText('Página 4 de 5')

    await clickButton('Siguiente')

    expect(await screen.findByText('Página 5 de 5')).toBeInTheDocument()
    expect(getListItemTexts()).toHaveLength(5)
    expect(router.state.location.search).toBe('?pagina=5')
  })

  it('con valores inválidos en la dirección no pide una consulta inválida', async () => {
    const fetchSpy = stubList(45)
    renderPage('/dev/listados?pagina=0&tamano=25')

    await screen.findByText('Página 1 de 5')

    expect(fetchSpy.mock.calls.map(([direccion]) => direccion)).toEqual(['/api/v1/dev/listados?pagina=1&tamano=10'])
  })

  it('sin registros lo dice y deja «Página 1 de 1»', async () => {
    stubList(0)
    renderPage()

    expect(await screen.findByText('No hay registros.')).toBeInTheDocument()
    expect(screen.getByText('Página 1 de 1')).toBeInTheDocument()
  })

  it('muestra el error de la API y permite reintentar', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ codigo: 'NO_AUTENTICADO', mensaje: 'Inicia sesión para continuar.' }), {
            status: 401,
          }),
        ),
    )
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('Inicia sesión para continuar.')
    stubList(3)

    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))

    expect(await screen.findByText('Registro 3')).toBeInTheDocument()
  })
})
