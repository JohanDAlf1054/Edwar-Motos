import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createCapturedLogger } from '../test-utils/log-capture.js';

const AUTORIZADO = 'https://app.ejemplo.com';

// Archivo aparte: `env.ts` lee las variables al importarse, así que se fijan antes de cualquier importación
vi.hoisted(() => {
    process.env.CORS_ORIGIN = 'https://app.ejemplo.com';
    process.env.DATABASE_URL ??= 'postgresql://usuario:clave@localhost:5433/edwar';
    process.env.MONGODB_URI ??= 'mongodb://localhost:27017/edwar?replicaSet=rs0';
});

const { createApp } = await import('../app.js');

afterAll(async () => {
    const { disconnectPrisma } = await import('../db/prisma.js');
    await disconnectPrisma();
});

describe('createApp con CORS_ORIGIN en el entorno', () => {
    it('autoriza por defecto el origen de la variable', async () => {
        const app = createApp({
            healthChecks: { postgresql: async () => {}, mongodb: async () => {} },
            logger: createCapturedLogger().logger,
        });

        const res = await request(app).get('/api/health').set('Origin', AUTORIZADO);

        expect(res.headers['access-control-allow-origin']).toBe(AUTORIZADO);
    });
});
