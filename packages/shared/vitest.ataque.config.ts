import { defineConfig } from 'vitest/config';

// Solo las pruebas temporales del probador adversarial (.claude/agents/probador-adversarial.md).
// Es independiente de vitest.config.ts: mergeConfig concatenaría su exclude en lugar de reemplazarlo.
export default defineConfig({
    test: {
        environment: 'node',
        include: ['src/**/*.ataque.test.ts'],
    },
});
