import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { HealthPage } from '../health-page.tsx'

const INFORME_OK = { estado: 'ok', servicios: { postgresql: 'ok', mongodb: 'ok' } }
const INFORME_FALLO = { estado: 'error', servicios: { postgresql: 'ok', mongodb: 'error' } }

/**
 * Responde a cada llamada de `fetch` con la respuesta siguiente de la lista (la última se repite).
 *
 * @param responses - Funciones que producen la respuesta de cada llamada, en orden.
 * @returns La función simulada que ocupa el lugar de `fetch`, para contar las llamadas.
 */
function stubFetchSequence(...responses: Array<() => Response | Promise<Response>>) {
  const fetchMock = vi.fn()
  responses.forEach((respond, index) => {
    if (index === responses.length - 1) fetchMock.mockImplementation(async () => respond())
    else fetchMock.mockImplementationOnce(async () => respond())
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/**
 * Crea la función que produce una respuesta JSON fija, para pasarla a `stubFetchSequence`.
 *
 * @param body - Valor que se serializa como cuerpo de la respuesta.
 * @param status - Estado HTTP de la respuesta; 200 por defecto.
 * @returns Una función que devuelve una `Response` nueva en cada llamada.
 */
function json(body: unknown, status = 200) {
  return () => new Response(JSON.stringify(body), { status })
}

/**
 * Dibuja la página con un `QueryClient` propio para que las pruebas no compartan caché.
 *
 * @param ui - Elemento de React que se dibuja.
 * @returns El resultado de `render` de React Testing Library.
 */
function renderWithClient(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

/**
 * Busca la fila de un servicio dentro de la lista de la página.
 *
 * @param nombre - Nombre que se muestra del servicio (por ejemplo, `PostgreSQL`).
 * @returns El elemento `li` que contiene el nombre y el estado del servicio.
 * @throws {Error} Si la página no muestra ese servicio.
 */
function getServiceRow(nombre: string) {
  return screen.getByText(nombre).closest('li') as HTMLElement
}

describe('HealthPage', () => {
  it('muestra el estado de carga mientras espera la respuesta', () => {
    stubFetchSequence(() => new Promise<Response>(() => {}))

    renderWithClient(<HealthPage />)

    expect(screen.getByText('Comprobando…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reintentar' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('muestra los dos servicios operativos cuando todo está bien', async () => {
    stubFetchSequence(json(INFORME_OK))

    renderWithClient(<HealthPage />)

    expect(await screen.findByText('PostgreSQL')).toBeInTheDocument()
    expect(within(getServiceRow('PostgreSQL')).getByText('Operativo')).toBeInTheDocument()
    expect(within(getServiceRow('MongoDB')).getByText('Operativo')).toBeInTheDocument()
    expect(screen.queryByText('Con fallo')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('señala el servicio caído cuando la API responde 503', async () => {
    stubFetchSequence(json(INFORME_FALLO, 503))

    renderWithClient(<HealthPage />)

    expect(await screen.findByText('MongoDB')).toBeInTheDocument()
    expect(within(getServiceRow('PostgreSQL')).getByText('Operativo')).toBeInTheDocument()
    expect(within(getServiceRow('MongoDB')).getByText('Con fallo')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('avisa que no se pudo contactar con la API cuando no hay respuesta', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    renderWithClient(<HealthPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo contactar con la API.')
    expect(screen.getByText('Sin conexión')).toBeInTheDocument()
    expect(screen.queryByText('PostgreSQL')).not.toBeInTheDocument()
  })

  it('si la API cae tras una consulta correcta, no deja a la vista el informe anterior', async () => {
    stubFetchSequence(json(INFORME_OK), () => {
      throw new TypeError('Failed to fetch')
    })
    const user = userEvent.setup()

    renderWithClient(<HealthPage />)
    expect(await screen.findByText('PostgreSQL')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Reintentar' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo contactar con la API.')
    expect(screen.getByText('Sin conexión')).toBeInTheDocument()
    expect(screen.queryByText('PostgreSQL')).not.toBeInTheDocument()
    expect(screen.queryByText('Operativo')).not.toBeInTheDocument()
  })

  it('al reconsultar muestra «Comprobando…» y no presenta el informe anterior como actual', async () => {
    stubFetchSequence(json(INFORME_OK), () => new Promise<Response>(() => {}))
    const user = userEvent.setup()

    renderWithClient(<HealthPage />)
    expect(await screen.findByText('PostgreSQL')).toBeInTheDocument()
    expect(screen.queryByText('Comprobando…')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Reintentar' }))

    expect(await screen.findByText('Comprobando…')).toBeInTheDocument()
    expect(screen.getByText('PostgreSQL').closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true')
  })

  it('«Reintentar» conserva el foco del teclado mientras consulta', async () => {
    stubFetchSequence(json(INFORME_OK), () => new Promise<Response>(() => {}))
    const user = userEvent.setup()

    renderWithClient(<HealthPage />)
    await screen.findByText('PostgreSQL')
    const boton = screen.getByRole('button', { name: 'Reintentar' })
    boton.focus()

    await user.keyboard('{Enter}')

    await screen.findByText('Comprobando…')
    expect(boton).toHaveFocus()
    expect(boton).toHaveAttribute('aria-disabled', 'true')
  })

  it('un doble clic en «Reintentar» envía una sola consulta nueva', async () => {
    const fetchMock = stubFetchSequence(json(INFORME_OK), () => new Promise<Response>(() => {}))
    const user = userEvent.setup()

    renderWithClient(<HealthPage />)
    await screen.findByText('PostgreSQL')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await user.dblClick(screen.getByRole('button', { name: 'Reintentar' }))

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('«Reintentar» vuelve a consultar y muestra el nuevo resultado', async () => {
    const fetchMock = stubFetchSequence(json(INFORME_FALLO, 503), json(INFORME_OK))
    const user = userEvent.setup()

    renderWithClient(<HealthPage />)
    expect(await screen.findByText('MongoDB')).toBeInTheDocument()
    expect(within(getServiceRow('MongoDB')).getByText('Con fallo')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Reintentar' }))

    await waitFor(() => expect(within(getServiceRow('MongoDB')).getByText('Operativo')).toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
