import { render, screen } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { describe, expect, it, vi } from 'vitest'
import { NotFoundPage, RouteErrorPage } from '../error-pages.tsx'

/**
 * Pantalla de prueba que siempre falla al dibujarse, con un mensaje que no debe llegar a la pantalla.
 *
 * @throws {Error} Siempre.
 */
function Explode(): never {
  throw new Error('detalle-secreto-del-fallo')
}

describe('NotFoundPage', () => {
  it('muestra el aviso en español y un enlace al inicio', () => {
    const router = createMemoryRouter([{ path: '*', element: <NotFoundPage /> }], { initialEntries: ['/nada'] })

    render(<RouterProvider router={router} />)

    expect(screen.getByText('Página no encontrada')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ir al inicio' })).toHaveAttribute('href', '/')
  })
})

describe('RouteErrorPage', () => {
  /**
   * Dibuja una ruta que falla al renderizar, con `RouteErrorPage` como pantalla de error.
   *
   * @returns El resultado de `render` de React Testing Library.
   */
  function renderFailingRoute() {
    const router = createMemoryRouter([{ errorElement: <RouteErrorPage />, children: [{ path: '/', element: <Explode /> }] }])
    return render(<RouterProvider router={router} />)
  }

  it('reemplaza una pantalla que falla por un aviso en español con enlace al inicio', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})

    renderFailingRoute()

    expect(screen.getByText('Ocurrió un error inesperado')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ir al inicio' })).toHaveAttribute('href', '/')
    vi.restoreAllMocks()
  })

  it('no muestra el mensaje ni la pila del error, solo los escribe en la consola', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { container } = renderFailingRoute()

    expect(container).not.toHaveTextContent('detalle-secreto-del-fallo')
    expect(container.querySelector('pre')).toBeNull()
    expect(consoleError).toHaveBeenCalledWith('Error en la ruta:', expect.objectContaining({ message: 'detalle-secreto-del-fallo' }))
    vi.restoreAllMocks()
  })
})
