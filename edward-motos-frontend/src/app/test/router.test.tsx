import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { describe, expect, it, vi } from 'vitest'
import { createQueryClient } from '../query-client.ts'
import { appRoutes, createAppRouter } from '../router.tsx'

describe('appRoutes', () => {
  it('la ruta «/salud» muestra la página de salud', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ estado: 'ok', servicios: { postgresql: 'ok', mongodb: 'ok' } })),
      ),
    )
    const router = createMemoryRouter(appRoutes, { initialEntries: ['/salud'] })

    render(
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )

    expect(screen.getByText('Estado del sistema')).toBeInTheDocument()
    expect(await screen.findByText('PostgreSQL')).toBeInTheDocument()
  })
})

describe('appRoutes (direcciones inexistentes)', () => {
  it.each(['/nada', '/a/b/c', '/%3Cimg%20src=x%3E', '/orden/1/'])(
    'muestra «Página no encontrada» en español para %s',
    (ruta) => {
      const router = createMemoryRouter(appRoutes, { initialEntries: [ruta] })

      render(
        <QueryClientProvider client={createQueryClient()}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      )

      expect(screen.getByText('Página no encontrada')).toBeInTheDocument()
      expect(screen.queryByText(/Unexpected Application Error/)).not.toBeInTheDocument()
    },
  )
})

describe('createAppRouter', () => {
  it('crea un enrutador cuya ruta envolvente contiene «/login» y «*»', () => {
    const router = createAppRouter()

    // No se fija la lista completa: en desarrollo hay además rutas de demostración entre las dos
    const paths = router.routes[0].children?.map((route) => route.path) ?? []
    expect(paths[0]).toBe('/login')
    expect(paths.at(-1)).toBe('*')
    router.dispose()
  })
})

describe('createQueryClient', () => {
  it('devuelve un cliente nuevo en cada llamada', () => {
    expect(createQueryClient()).not.toBe(createQueryClient())
  })
})
