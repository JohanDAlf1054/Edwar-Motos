import { configDefaults, defineConfig } from 'vitest/config'

// Pruebas unitarias de la infraestructura de e2e (support/ y global-teardown.ts; sus pruebas van en support/test/ y test/). No lanzan
// navegadores ni necesitan Docker: las pruebas de Playwright viven en tests/ y se ejecutan con
// `pnpm test:e2e`. scripts/start-api.ts arranca la API al importarse y solo lo cubre esa ejecución;
// scripts/check-historias.ts es solo la entrada de la verificación de historias, cuya lógica está
// en support/historias-cubiertas.ts, con sus pruebas.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['support/**/*.test.ts', 'test/**/*.test.ts'],
    // Las pruebas temporales del probador adversarial se ejecutan aparte (vitest.ataque.config.ts)
    exclude: [...configDefaults.exclude, '**/*.ataque.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['support/**/*.ts', 'global-teardown.ts'],
      exclude: ['**/*.test.ts'],
      thresholds: { lines: 70 },
    },
  },
})
