import type { RouteObject } from 'react-router'

/**
 * Rutas que solo existen en desarrollo, para probar en el navegador piezas que todavía no tienen una
 * pantalla real. Fuera de desarrollo la lista queda vacía y, como Vite reemplaza `import.meta.env.DEV`
 * al compilar, las pantallas no entran en el paquete de producción. Cada demostración agrega aquí su
 * ruta, con `lazy`.
 */
export const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: '/dev/formularios',
        hydrateFallbackElement: <></>,
        lazy: async () => ({ Component: (await import('@/dev/form-errors-demo-page.tsx')).FormErrorsDemoPage }),
      },
      {
        path: '/dev/listados',
        hydrateFallbackElement: <></>,
        lazy: async () => ({ Component: (await import('@/dev/paginacion-demo-page.tsx')).PaginationDemoPage }),
      },
    ]
  : []
