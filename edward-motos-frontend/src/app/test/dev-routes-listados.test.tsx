import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQueryClient } from '../query-client.ts'
import { appRoutes } from '../router.tsx'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('ruta de demostración de listados', () => {
  it('en desarrollo, «/dev/listados» carga la pantalla', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    // La pantalla se carga con `lazy`: importarla antes evita que, con el equipo cargado, la espera se agote
    await import('@/dev/paginacion-demo-page.tsx')
    const router = createMemoryRouter(appRoutes, { initialEntries: ['/dev/listados'] })

    render(
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Demostración de listados')).toBeInTheDocument()
  }, 20_000)

  it('fuera de desarrollo no hay rutas de demostración', async () => {
    vi.stubEnv('DEV', false)
    vi.resetModules()

    const { devRoutes } = await import('../dev-routes.tsx')

    expect(devRoutes).toEqual([])
  })
})
