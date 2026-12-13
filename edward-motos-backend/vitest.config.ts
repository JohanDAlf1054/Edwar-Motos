import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'node',
        // env.ts exige JWT_SECRET y las pruebas no leen .env. Esta clave empieza por «prueba-»: en
        // producción la API la rechaza (HT-14), así que no sirve fuera de las pruebas. NODE_ENV se fija
        // para que uno heredado del shell (por ejemplo production) no haga fallar esa guarda, y
        // CORS_ORIGIN vacía (equivale a ausente) para que una del equipo no cambie las respuestas
        env: { NODE_ENV: 'test', JWT_SECRET: 'prueba-vitest-api-clave-solo-para-pruebas', CORS_ORIGIN: '' },
        include: ['src/**/*.test.ts'],
        // Las pruebas temporales del probador adversarial se ejecutan aparte (vitest.ataque.config.ts)
        exclude: [...configDefaults.exclude, 'src/**/*.ataque.test.ts'],
        coverage: {
            provider: 'v8',
            include: ['src/**/*.ts'],
            // Solo se excluyen las pruebas, el código generado (cliente de Prisma), los puntos de
            // arranque (index.ts y los scripts de línea de comandos) y las utilidades de prueba
            exclude: [
                'src/**/*.test.ts',
                'src/generated/**',
                'src/index.ts',
                'src/scripts/**',
                'src/test-utils/**',
            ],
            thresholds: { lines: 70 },
        },
    },
});
