# Edwar Motos: gestión de órdenes de servicio

Versión preliminar (producto mínimo viable) de un sistema para gestionar las órdenes de servicio de un taller de motos. Esta versión cubre el núcleo del sistema: inicio de sesión, órdenes de servicio, clientes y vehículos.

## Tecnologías

- **Web:** React 19, Vite, TypeScript, React Router y TanStack Query.
- **API:** Node.js con Express 5, Prisma (PostgreSQL) y Mongoose (MongoDB).
- **Paquete compartido** (`packages/shared`): esquemas de Zod, tipos y enums que usan la web y la API.
- **Monorepo** con pnpm.

## Qué incluye

- **Inicio de sesión** con cookies httpOnly, token anti-CSRF y renovación automática. También el cambio obligatorio de la contraseña temporal y el cierre de sesión por inactividad.
- **Órdenes de servicio:**
  - Listado con búsqueda, filtros por estado, técnico, procedimiento y fechas, y paginación.
  - Registro en seis pasos.
  - Detalle de la orden: procedimientos, repuestos, mano de obra, cobros, saldo, historial y cambios de estado.
  - Cancelación con motivo. Solo puede haber una orden abierta por vehículo.
- **Clientes:** listado, detalle, creación, edición e inactivación (se bloquea si el cliente tiene órdenes abiertas).
- **Vehículos:** listado, detalle, creación, edición y traspaso a otro cliente.
- **Permisos por rol:** Administrador y Técnico.
- **Tema claro y oscuro**, y diseño adaptable desde 320 px.

## Qué no incluye esta versión

- Evidencias fotográficas y logos de las marcas (requieren almacenamiento de objetos).
- Recuperación de contraseña por correo.
- Los módulos de marcas, procedimientos, usuarios, roles, configuración y bitácora: aparecen en el menú como «no disponible».

## Requisitos

- Node.js 22 o superior.
- pnpm 12.
- Docker (para PostgreSQL y MongoDB).

## Puesta en marcha

```bash
pnpm install
cp infra/.env.example infra/.env
cp edward-motos-backend/.env.example edward-motos-backend/.env
pnpm db:up
pnpm build:shared
pnpm --filter edward-motos-backend exec prisma migrate deploy
pnpm --filter edward-motos-backend exec prisma generate
```

En `edward-motos-backend/.env` se completan `JWT_SECRET` (mínimo 32 caracteres), `ADMIN_NOMBRE`, `ADMIN_IDENTIFICACION` y `ADMIN_CORREO`. Para generar la clave:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Después se cargan los datos:

```bash
pnpm --filter edward-motos-backend exec prisma db seed
DEMO_CONTRASENA='UnaClave#2026' pnpm --filter edward-motos-backend seed:demo
```

- `prisma db seed` carga los datos iniciales: permisos, roles, configuración, marcas y el Administrador.
- `seed:demo` carga los datos de demostración: dos técnicos, procedimientos, clientes, vehículos y órdenes en distintos estados. También fija `DEMO_CONTRASENA` como contraseña del Administrador y de los técnicos.

Por último se arrancan la API y la web, cada una en su terminal:

```bash
pnpm dev:api   # API en http://localhost:3000
pnpm dev:web   # web en http://localhost:5173
```

## Pruebas

```bash
pnpm test            # suite completa (necesita pnpm db:up)
pnpm test:e2e        # pruebas de extremo a extremo con Playwright
```

## Compilación de producción

```bash
pnpm build:prod
docker build -t edwar-motos .
```
