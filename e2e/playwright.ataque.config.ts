import { defineConfig } from '@playwright/test'
import baseConfig from './playwright.config.ts'

/**
 * Configuración de las pruebas temporales del probador adversarial (`*.ataque.spec.ts`): la misma
 * de `playwright.config.ts` (mismos servidores, puertos y proyectos), pero ejecuta solo esos
 * archivos. Se usa con `pnpm --filter @edwar-motos/e2e test:ataque`.
 */
export default defineConfig({
  ...baseConfig,
  testIgnore: [],
  testMatch: '**/*.ataque.spec.ts',
})
