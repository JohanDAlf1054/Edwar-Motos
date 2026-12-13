import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    assertTemporaryDatabaseName,
    createMigratedTestDatabase,
    dropPostgresTestDatabase,
    setPostgresTestUrl,
} from '../postgres.js';

// Crear una base y migrarla puede tardar más que los 5 s por defecto en un CI lento
const TIEMPO_BASE_TEMPORAL = 30_000;

/**
 * Consulta una base y cierra la conexión.
 *
 * @param url - Base a la que se conecta.
 * @param sql - Consulta que devuelve una columna llamada `valor`.
 * @returns El valor de cada fila.
 * @throws Si no se puede conectar o la consulta falla.
 */
async function queryValues(url: string, sql: string): Promise<unknown[]> {
    const client = new Client({ connectionString: url });
    await client.connect();
    try {
        const { rows } = await client.query<{ valor: unknown }>(sql);
        return rows.map((fila) => fila.valor);
    } finally {
        await client.end();
    }
}

/**
 * Busca una base en el servidor de pruebas.
 *
 * @param nombre - Nombre de la base.
 * @returns El nombre si la base existe, o una lista vacía.
 * @throws Si no se puede conectar o la consulta falla.
 */
async function findDatabaseByName(nombre: string): Promise<unknown[]> {
    return queryValues(setPostgresTestUrl(), `SELECT datname AS valor FROM pg_database WHERE datname = '${nombre}'`);
}

describe('setPostgresTestUrl', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('apunta al PostgreSQL de Compose si DATABASE_URL no existe', () => {
        vi.stubEnv('DATABASE_URL', undefined);

        const url = setPostgresTestUrl();

        expect(url).toBe('postgresql://edwar:edwar_dev@localhost:5433/edwar_motos');
        expect(process.env.DATABASE_URL).toBe(url);
    });

    it('conserva la DATABASE_URL que ya exista', () => {
        vi.stubEnv('DATABASE_URL', 'postgresql://otro:clave@servidor:5432/base');

        expect(setPostgresTestUrl()).toBe('postgresql://otro:clave@servidor:5432/base');
    });
});

describe('assertTemporaryDatabaseName', () => {
    it('acepta el nombre de una base temporal', () => {
        expect(() => assertTemporaryDatabaseName('prueba_0123abcd')).not.toThrow();
    });

    it.each(['edwar_motos', 'postgres', '', 'prueba_', 'prueba_0123abc', 'prueba_0123abcde', 'mi_prueba_0123abcd'])(
        'rechaza «%s»',
        (nombre) => {
            expect(() => assertTemporaryDatabaseName(nombre)).toThrow('no es una base temporal');
        },
    );
});

describe('createMigratedTestDatabase y dropPostgresTestDatabase', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it(
        'crea una base aparte con las 12 tablas y después la borra, también si se repite',
        async () => {
            const url = await createMigratedTestDatabase();
            const nombre = new URL(url).pathname.slice(1);
            try {
                const tablas = await queryValues(
                    url,
                    "SELECT tablename AS valor FROM pg_tables WHERE schemaname = 'public'",
                );
                expect(nombre).toMatch(/^prueba_[0-9a-f]{8}$/);
                expect(tablas).toHaveLength(12);
            } finally {
                await dropPostgresTestDatabase(url);
            }

            await expect(findDatabaseByName(nombre)).resolves.toEqual([]);
            await expect(dropPostgresTestDatabase(url)).resolves.toBeUndefined();
        },
        TIEMPO_BASE_TEMPORAL,
    );

    it(
        'borra la base aunque DATABASE_URL esté apuntando a ella',
        async () => {
            const url = await createMigratedTestDatabase();
            vi.stubEnv('DATABASE_URL', url);

            await expect(dropPostgresTestDatabase(url)).resolves.toBeUndefined();
        },
        TIEMPO_BASE_TEMPORAL,
    );

    it(
        'borra la base y propaga el error si una migración falla',
        async () => {
            const carpeta = await mkdtemp(join(tmpdir(), 'migraciones-'));
            try {
                await mkdir(join(carpeta, '0001_falla'));
                // El mensaje lleva el nombre de la base: otras pruebas crean bases a la vez
                await writeFile(
                    join(carpeta, '0001_falla', 'migration.sql'),
                    "DO $$ BEGIN RAISE EXCEPTION 'falla en %', current_database(); END $$;",
                );

                const error = await createMigratedTestDatabase(pathToFileURL(carpeta + sep)).catch(
                    (motivo: unknown) => motivo as Error,
                );

                const nombre = /falla en (prueba_[0-9a-f]{8})/.exec((error as Error).message)?.[1];
                expect(nombre).toBeDefined();
                await expect(findDatabaseByName(nombre!)).resolves.toEqual([]);
            } finally {
                await rm(carpeta, { recursive: true, force: true });
            }
        },
        TIEMPO_BASE_TEMPORAL,
    );

    it(
        'borra la base y propaga el error si no puede leer las migraciones',
        async () => {
            // Se fija el nombre de la base para poder buscarla: otras pruebas crean bases a la vez
            const sufijo = randomUUID().slice(0, 8);
            vi.resetModules();
            vi.doMock('node:crypto', () => ({ randomUUID: () => sufijo }));
            try {
                const modulo = await import('../postgres.js');
                const inexistente = pathToFileURL(join(tmpdir(), 'no-existe-edwar') + sep);

                await expect(modulo.createMigratedTestDatabase(inexistente)).rejects.toMatchObject({
                    code: 'ENOENT',
                });

                await expect(findDatabaseByName(`prueba_${sufijo}`)).resolves.toEqual([]);
            } finally {
                vi.doUnmock('node:crypto');
                vi.resetModules();
                // Solo hace algo si la prueba falló y la base quedó creada
                const url = new URL(setPostgresTestUrl());
                url.pathname = `/prueba_${sufijo}`;
                await dropPostgresTestDatabase(url.href);
            }
        },
        TIEMPO_BASE_TEMPORAL,
    );

    it(
        'borra la base aunque tenga conexiones abiertas',
        async () => {
            const url = await createMigratedTestDatabase();
            const abierta = new Client({ connectionString: url });
            abierta.on('error', () => {}); // al borrar la base, el servidor corta esta conexión
            await abierta.connect();
            try {
                await expect(dropPostgresTestDatabase(url)).resolves.toBeUndefined();
            } finally {
                await abierta.end().catch(() => {});
                await dropPostgresTestDatabase(url);
            }
        },
        TIEMPO_BASE_TEMPORAL,
    );

    it('rechazan si PostgreSQL no responde', async () => {
        const url = 'postgresql://edwar:edwar_dev@localhost:1/prueba_0123abcd';
        vi.stubEnv('DATABASE_URL', url);

        await expect(createMigratedTestDatabase()).rejects.toThrow();
        await expect(dropPostgresTestDatabase(url)).rejects.toThrow();
    });

    it.each(['edwar_motos', 'postgres', 'prueba_', 'prueba_1234567z'])(
        'se niega a borrar «%s», que no es una base temporal',
        async (nombre) => {
            // Puerto cerrado a propósito: si la comprobación se rompe, la prueba no puede llegar
            // a un servidor real ni borrar nada
            const url = `postgresql://edwar:edwar_dev@localhost:1/${nombre}`;

            await expect(dropPostgresTestDatabase(url)).rejects.toThrow('no es una base temporal');
        },
    );
});
