import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
// Se carga de antemano para que el `lazy` de la ruta la tome de la caché: con la máquina cargada,
// compilar la pantalla por primera vez tarda más de lo que espera `findByRole`
import '@/dev/form-errors-demo-page.tsx'
import { devRoutes } from '../dev-routes.tsx'
import { createQueryClient } from '../query-client.ts'
import { appRoutes } from '../router.tsx'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('devRoutes (HT-20)', () => {
  it('en desarrollo, «/dev/formularios» muestra la demostración de errores de formulario', async () => {
    const router = createMemoryRouter(appRoutes, { initialEntries: ['/dev/formularios'] })

    render(
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )

    expect(
      await screen.findByRole('heading', { name: 'Demostración de errores de formulario' }),
    ).toBeInTheDocument()
    router.dispose()
  })

  it('fuera de desarrollo la lista queda vacía', async () => {
    expect(devRoutes.map((route) => route.path)).toContain('/dev/formularios')
    vi.stubEnv('DEV', false)
    vi.resetModules()

    const production = await import('../dev-routes.tsx')

    expect(production.devRoutes).toEqual([])
  })

  it('fuera de desarrollo, «/dev/formularios» muestra «Página no encontrada»', async () => {
    vi.stubEnv('DEV', false)
    vi.resetModules()
    const production = await import('../router.tsx')
    const router = createMemoryRouter(production.appRoutes, { initialEntries: ['/dev/formularios'] })

    render(<RouterProvider router={router} />)

    expect(await screen.findByText('Página no encontrada')).toBeInTheDocument()
    router.dispose()
  })
})
