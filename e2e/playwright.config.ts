import { defineConfig, devices } from '@playwright/test'
import { E2E_API_PORT, E2E_WEB_PORT } from './support/entorno.ts'

const isCi = Boolean(process.env.CI)

/**
 * Configuración de Playwright (RNF17): Chromium en ancho de escritorio y en ancho de celular.
 * Levanta su propia API (3999) y su propia web (5199) con bases temporales `edwar_e2e`, así que
 * necesita `pnpm db:up` pero nunca toca las bases ni los servidores de desarrollo.
 */
export default defineConfig({
  testDir: './tests',
  // Las pruebas temporales del probador adversarial se ejecutan aparte (playwright.ataque.config.ts)
  testIgnore: '**/*.ataque.spec.ts',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: isCi,
  retries: isCi ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  globalTeardown: './global-teardown.ts',
  use: {
    baseURL: `http://localhost:${E2E_WEB_PORT}`,
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'escritorio', use: { ...devices['Desktop Chrome'] } },
    { name: 'celular', use: { ...devices['Pixel 5'] } },
  ],
  webServer: [
    {
      name: 'API',
      command: 'pnpm exec tsx scripts/start-api.ts',
      url: `http://localhost:${E2E_API_PORT}/api/health`,
      // Por defecto Playwright descarta la salida estándar: sin esto un fallo al arrancar no dice nada
      stdout: 'pipe',
      // Nunca se reutiliza un servidor ya abierto: podría ser el de desarrollo, con sus bases
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      name: 'Web',
      command: `pnpm --filter edward-motos-frontend exec vite --port ${E2E_WEB_PORT} --strictPort`,
      url: `http://localhost:${E2E_WEB_PORT}`,
      env: { API_PROXY_TARGET: `http://localhost:${E2E_API_PORT}` },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
})
