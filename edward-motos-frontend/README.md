# edward-motos-frontend

Aplicación web de Edwar Motos (gestión de órdenes de servicio de un taller de motos). Hoy tiene la base técnica y una página de salud que consulta `GET /api/health`; las pantallas de dominio llegan con cada historia de usuario.

**Tecnologías:** React 19, TypeScript, Vite, Tailwind 4, shadcn/ui (Base UI, estilo Nova), TanStack Query, React Router 8 (modo data), React Hook Form y Zod. Pruebas con Vitest y React Testing Library.

## Comandos

Se ejecutan desde la **raíz del repositorio** (pnpm 12, Node 22 o superior). La web consume `@edwar-motos/shared` compilado (`packages/shared/dist`): los scripts `dev:web` y `build:web` lo compilan solos; con `pnpm --filter` directo hay que ejecutar antes `pnpm build:shared`.

```bash
pnpm dev:web                                          # servidor de desarrollo en http://localhost:5173
pnpm build:web                                        # tsc -b y vite build
pnpm --filter edward-motos-frontend test              # pruebas (no necesitan Docker)
pnpm --filter edward-motos-frontend test:coverage     # mínimo del 70 % de líneas
pnpm --filter edward-motos-frontend exec tsc -b       # revisar tipos
pnpm --filter edward-motos-frontend lint
```

## Estructura de `src/`

| Carpeta | Contenido |
|---|---|
| `app/` | `createQueryClient`, `createAppRouter` y la lista `appRoutes`, donde cada módulo agrega sus rutas |
| `features/<módulo>/` | Página, hooks y función de consulta de cada módulo (hoy solo `health/`) |
| `components/ui/` | Componentes de shadcn/ui; los genera el CLI, no se editan a mano sin necesidad |
| `lib/utils.ts` | `cn`, para combinar clases |

El alias `@/` apunta a `src/`.

## Conexión con la API

La API solo autoriza por CORS el dominio de su variable `CORS_ORIGIN`. En desarrollo no hace falta: el servidor de Vite reenvía `/api` a `http://localhost:3000` (`vite.config.ts`), así que para el navegador es el mismo origen. Si cambia el `PORT` de la API, se define `API_PROXY_TARGET` al arrancar Vite (por ejemplo `http://localhost:3999`). Para ver la página de salud hacen falta la API y las bases de datos: `pnpm db:up` y `pnpm dev:api`.

Las respuestas de la API se validan con los esquemas de `@edwar-motos/shared`; la web no define esquemas de respuesta propios.

## Agregar componentes de shadcn/ui

```bash
cd edward-motos-frontend
pnpm dlx shadcn@latest add <componente>
```

La configuración está en `components.json`.

## Notas

- El React Compiler está activado con `@rolldown/plugin-babel` (`vite.config.ts`).
- No se permiten `enum` de TypeScript ni propiedades declaradas en los parámetros del constructor (`erasableSyntaxOnly`).
- Si `vite` o `vite build` fallan con «Invalid regular expression: missing /», la extensión de VS Code Console Ninja pudo inyectar código en `node_modules/.pnpm/vite@…/node_modules/vite/bin/vite.js`: restaura la primera línea `#!/usr/bin/env node` y borra el bloque entre `build-hook-start` y `build-hook-end`.
