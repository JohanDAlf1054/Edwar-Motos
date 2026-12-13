import { COOKIE_TOKEN_ACCESO, COOKIE_TOKEN_CSRF, ENCABEZADO_CSRF } from '@edwar-motos/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropTestDatabase, openTestDatabase } from '../../../test-utils/mongo.js';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../../test-utils/postgres.js';
import { createTestCsrfToken, createTestSession, createTestUser } from '../../../test-utils/sesiones.js';

let url: string;
let cookie: string;
let csrf: string;
let createApp: typeof import('../../../app.js').createApp;
let Bitacora: typeof import('../bitacora.model.js').Bitacora;
let recordAuditEntry: typeof import('../index.js').recordAuditEntry;

beforeAll(async () => {
    // Las rutas de /api/v1 piden un usuario autenticado, y su sesión vive en PostgreSQL con migraciones
    url = await createMigratedTestDatabase();
    vi.stubEnv('DATABASE_URL', url);
    await openTestDatabase();
    // Importación diferida: env.ts valida las variables al evaluarse
    const { prisma } = await import('../../../db/prisma.js');
    const { signAccessToken } = await import('../../autenticacion/token-acceso.js');
    const usuarioId = await createTestUser(prisma);
    const sesionId = await createTestSession(prisma, usuarioId);
    csrf = await createTestCsrfToken(sesionId);
    // Las peticiones que modifican datos exigen también el token anti-CSRF, en su cookie y en su encabezado (HT-11)
    cookie = `${COOKIE_TOKEN_ACCESO}=${await signAccessToken({ usuarioId, sesionId })}; ${COOKIE_TOKEN_CSRF}=${csrf}`;
    ({ createApp } = await import('../../../app.js'));
    ({ Bitacora } = await import('../bitacora.model.js'));
    ({ recordAuditEntry } = await import('../index.js'));
});

afterAll(async () => {
    const { disconnectPrisma } = await import('../../../db/prisma.js');
    await disconnectPrisma();
    await dropTestDatabase();
    await dropPostgresTestDatabase(url);
    vi.unstubAllEnvs();
}, 30_000);

beforeEach(async () => {
    // La bitácora rechaza deleteMany: el vaciado de las pruebas usa el driver nativo, solo aquí
    await Bitacora.collection.deleteMany({});
});

describe('la bitácora no ofrece operaciones de escritura por la API (HT-16, criterio 2)', () => {
    it.each(['post', 'put', 'patch', 'delete'] as const)(
        '%s a /api/v1/bitacora y a /api/v1/bitacora/:id, con un usuario autenticado, responden 404 NO_ENCONTRADO y no cambian la bitácora',
        async (metodo) => {
            const registro = await recordAuditEntry({
                registroId: '7',
                registroEtiqueta: 'Recepción',
                usuarioId: 4,
                modulo: 'ROLES',
                accion: 'CREACION',
            });
            const original = await Bitacora.findById(registro.id).lean();
            const app = createApp();

            for (const ruta of ['/api/v1/bitacora', `/api/v1/bitacora/${registro.id}`]) {
                const peticion = request(app)[metodo](ruta).set('Cookie', cookie).set(ENCABEZADO_CSRF, csrf);
                const respuesta = await (metodo === 'delete' ? peticion : peticion.send({ detalle: 'cambiado' }));

                expect(respuesta.status).toBe(404);
                expect(respuesta.body).toMatchObject({ codigo: 'NO_ENCONTRADO' });
            }
            expect(await Bitacora.findById(registro.id).lean()).toEqual(original);
            expect(await Bitacora.countDocuments()).toBe(1);
        },
    );

    it('sin token, las mismas peticiones responden 401 y la bitácora no cambia', async () => {
        const registro = await recordAuditEntry({
            registroId: '7',
            registroEtiqueta: 'Recepción',
            usuarioId: 4,
            modulo: 'ROLES',
            accion: 'CREACION',
        });
        const original = await Bitacora.findById(registro.id).lean();
        const app = createApp();

        for (const metodo of ['post', 'put', 'patch', 'delete'] as const) {
            const respuesta = await request(app)[metodo](`/api/v1/bitacora/${registro.id}`);

            expect(respuesta.status, metodo).toBe(401);
        }
        expect(await Bitacora.findById(registro.id).lean()).toEqual(original);
    });
});
