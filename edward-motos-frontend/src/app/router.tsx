import { createBrowserRouter, type RouteObject } from 'react-router'
import { HealthPage } from '@/features/health/health-page.tsx'
import { devRoutes } from './dev-routes.tsx'
import { NotFoundPage, RouteErrorPage } from './error-pages.tsx'

/**
 * Rutas de la web. La ruta sin ruta propia (pathless) que las envuelve captura cualquier error de
 * una pantalla con `RouteErrorPage`, y `*` atiende las direcciones que no existen. Hoy solo está la
 * página de salud; cada módulo agrega las suyas dentro de `children`. `devRoutes` solo tiene rutas
 * en desarrollo.
 */
export const appRoutes: RouteObject[] = [
  {
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/', element: <HealthPage /> },
      ...devRoutes,
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]

/**
 * Crea el enrutador del navegador con las rutas de la web.
 *
 * @returns Un enrutador listo para pasarlo a `RouterProvider`.
 */
export function createAppRouter() {
  return createBrowserRouter(appRoutes)
}
