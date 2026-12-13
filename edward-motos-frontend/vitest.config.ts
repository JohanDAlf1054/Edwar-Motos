import { configDefaults, defineConfig } from 'vitest/config'
import { srcAlias } from './vite.alias.ts'

export default defineConfig({
  resolve: {
    alias: srcAlias,
  },
  test: {
    environment: 'jsdom',
    // test/vite.proxy.test.ts prueba la función de configuración de Vite, que vive fuera de src/
    include: ['src/**/*.test.{ts,tsx}', 'test/vite.proxy.test.ts'],
    // Las pruebas temporales del probador adversarial se ejecutan aparte (vitest.ataque.config.ts)
    exclude: [...configDefaults.exclude, 'src/**/*.ataque.test.{ts,tsx}'],
    setupFiles: ['src/test-setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // Solo se excluyen las pruebas, el punto de arranque (main.tsx), la preparación de las
      // pruebas (test-setup.ts) y el código generado por el CLI de shadcn/ui
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/main.tsx',
        'src/test-setup.ts',
        // Código que genera el CLI de shadcn/ui
        'src/components/ui/**',
        'src/lib/utils.ts',
      ],
      thresholds: { lines: 70 },
    },
  },
})
