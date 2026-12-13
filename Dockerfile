# Una sola imagen: la API de Express sirve también la web compilada (edward-motos-backend/public).
# Se construye desde la raíz del repositorio: docker build -t edwar-motos .
# No contiene secretos: DATABASE_URL, MONGODB_URI y el resto llegan por variables de entorno.

ARG NODE_VERSION=22
ARG PNPM_VERSION=12.23.0

# ---------- base: Node y pnpm ----------
FROM node:${NODE_VERSION}-slim AS base
ARG PNPM_VERSION
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /app

# Los package.json del monorepo, copiados antes que el código para aprovechar la caché de capas
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY edward-motos-backend/package.json edward-motos-backend/
COPY edward-motos-frontend/package.json edward-motos-frontend/

# ---------- build: compila shared, la web y la API ----------
FROM manifests AS build
RUN pnpm install --frozen-lockfile \
    --filter "edward-motos-backend..." --filter "edward-motos-frontend..."
COPY packages/shared packages/shared
COPY edward-motos-backend edward-motos-backend
COPY edward-motos-frontend edward-motos-frontend
# prisma generate no se conecta a la base: la URL solo debe existir para cargar prisma7.config.ts
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build \
    pnpm --filter edward-motos-backend exec prisma generate
RUN pnpm build:prod

# ---------- prod-deps: solo las dependencias de producción de la API ----------
FROM manifests AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter "edward-motos-backend..."

# ---------- runtime: lo mínimo para ejecutar la API ----------
FROM node:${NODE_VERSION}-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app/edward-motos-backend

# Se conserva la disposición del monorepo: @edwar-motos/shared se enlaza desde node_modules
COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=prod-deps /app/edward-motos-backend/node_modules ./node_modules
COPY --from=prod-deps /app/packages/shared/node_modules /app/packages/shared/node_modules
COPY --from=build /app/packages/shared/package.json /app/packages/shared/package.json
COPY --from=build /app/packages/shared/dist /app/packages/shared/dist
COPY --from=build /app/edward-motos-backend/package.json ./package.json
COPY --from=build /app/edward-motos-backend/dist ./dist
COPY --from=build /app/edward-motos-backend/public ./public

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# node directo (no pnpm ni npm) para que SIGTERM llegue a la API y corra su cierre ordenado
CMD ["node", "dist/index.js"]
