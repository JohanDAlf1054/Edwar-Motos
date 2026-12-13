import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'node',
        include: ['src/**/*.test.ts'],
        // Las pruebas temporales del probador adversarial se ejecutan aparte (vitest.ataque.config.ts)
        exclude: [...configDefaults.exclude, 'src/**/*.ataque.test.ts'],
        coverage: {
            provider: 'v8',
            include: ['src/**/*.ts'],
            exclude: ['src/**/*.test.ts'],
            thresholds: { lines: 70 },
        },
    },
});
