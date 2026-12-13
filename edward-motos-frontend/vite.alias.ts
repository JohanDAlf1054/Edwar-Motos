import { fileURLToPath } from 'node:url'

/** Alias `@` → `src/`, compartido por Vite (`vite.config.ts`) y Vitest (`vitest.config.ts`). */
export const srcAlias = {
  '@': fileURLToPath(new URL('./src', import.meta.url)),
}
