import { defineConfig } from 'vitest/config'

// Pruebas unitarias temporales del probador adversarial sobre la infraestructura de e2e
// (`*.ataque.test.ts`). Los ataques con Playwright usan playwright.ataque.config.ts.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/*.ataque.test.ts'],
    exclude: ['node_modules/**'],
    passWithNoTests: true,
  },
})
