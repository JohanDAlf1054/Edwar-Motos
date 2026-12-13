import { defineConfig } from 'vitest/config';

// Solo las pruebas temporales del probador adversarial (.claude/agents/probador-adversarial.md).
// Es independiente de vitest.config.ts: mergeConfig concatenaría su exclude en lugar de reemplazarlo.
export default defineConfig({
    test: {
        environment: 'node',
        // env.ts exige JWT_SECRET (HT-14); mismos valores que vitest.config.ts
        env: { NODE_ENV: 'test', JWT_SECRET: 'prueba-vitest-api-clave-solo-para-pruebas', CORS_ORIGIN: '' },
        include: ['src/**/*.ataque.test.ts'],
    },
});
