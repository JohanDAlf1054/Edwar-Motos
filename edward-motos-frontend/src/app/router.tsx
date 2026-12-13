import { createBrowserRouter, Navigate, type RouteObject } from 'react-router'
import { HealthPage } from '@/features/health/health-page.tsx'
import { ChangePasswordPage, LoginPage } from '@/features/autenticacion/login-page.tsx'
import { NoDisponiblePage, PerfilPage } from '@/features/autenticacion/perfil-page.tsx'
import { OrdenesPage } from '@/features/ordenes/ordenes-page.tsx'
import { RegistrarOrdenPage } from '@/features/ordenes/registrar-orden-page.tsx'
import { OrdenDetallePage } from '@/features/ordenes/orden-detalle-page.tsx'
import { ClientesPage } from '@/features/clientes/clientes-page.tsx'
import { ClienteDetallePage } from '@/features/clientes/cliente-detalle-page.tsx'
import { VehiculosPage } from '@/features/vehiculos/vehiculos-page.tsx'
import { VehiculoDetallePage } from '@/features/vehiculos/vehiculo-detalle-page.tsx'
import { AppLayout } from './layout/app-layout.tsx'
import { devRoutes } from './dev-routes.tsx'
import { NotFoundPage, RouteErrorPage } from './error-pages.tsx'

const NO_DISPONIBLES = ['marcas', 'procedimientos', 'usuarios', 'roles', 'configuracion', 'bitacora']

/**
 * Rutas de la web. Las pantallas con sesión van dentro de `AppLayout`, que lleva al inicio de sesión si no la
 * hay. `*` atiende las direcciones que no existen y `devRoutes` solo tiene rutas en desarrollo.
 */
export const appRoutes: RouteObject[] = [
  {
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/cambiar-contrasena', element: <ChangePasswordPage /> },
      { path: '/salud', element: <HealthPage /> },
      {
        element: <AppLayout />,
        children: [
          { path: '/', element: <Navigate to="/ordenes" replace /> },
          { path: '/ordenes', element: <OrdenesPage />, handle: { titulo: 'Órdenes de servicio' } },
          { path: '/ordenes/registrar', element: <RegistrarOrdenPage />, handle: { titulo: 'Registrar orden' } },
          { path: '/ordenes/:numero', element: <OrdenDetallePage />, handle: { titulo: 'Detalle de la orden' } },
          { path: '/clientes', element: <ClientesPage />, handle: { titulo: 'Clientes' } },
          { path: '/clientes/:id', element: <ClienteDetallePage />, handle: { titulo: 'Detalle del cliente' } },
          { path: '/vehiculos', element: <VehiculosPage />, handle: { titulo: 'Vehículos' } },
          { path: '/vehiculos/:id', element: <VehiculoDetallePage />, handle: { titulo: 'Detalle del vehículo' } },
          { path: '/perfil', element: <PerfilPage />, handle: { titulo: 'Mi perfil' } },
          ...NO_DISPONIBLES.map((ruta) => ({ path: `/${ruta}`, element: <NoDisponiblePage />, handle: { titulo: 'No disponible' } })),
        ],
      },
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
