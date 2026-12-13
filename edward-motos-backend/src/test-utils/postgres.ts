import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Client } from 'pg';

const URL_LOCAL = 'postgresql://edwar:edwar_dev@localhost:5433/edwar_motos'; // el de infra/docker-compose.yml
const CARPETA_MIGRACIONES = new URL('../../prisma/migrations/', import.meta.url);
const PREFIJO_TEMPORAL = 'prueba_';

/**
 * Apunta `DATABASE_URL` al PostgreSQL de Docker Compose, salvo que la variable ya exista.
 * Se llama antes de importar `env.ts` y de `openTestDatabase`. Requiere `pnpm db:up`.
 *
 * @returns La URL que usarán las pruebas.
 */
export function setPostgresTestUrl(): string {
    process.env.DATABASE_URL ??= URL_LOCAL;
    return process.env.DATABASE_URL;
}

/**
 * Ejecuta SQL en una conexión que se abre y se cierra para esa llamada.
 *
 * @param url - Base a la que se conecta.
 * @param sentencias - Textos SQL, que se ejecutan en orden. Cada uno puede traer varias sentencias.
 * @returns Una promesa que se resuelve al terminar.
 * @throws Si no se puede conectar o una sentencia falla.
 */
async function runSql(url: string, sentencias: string[]): Promise<void> {
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
    await client.connect();
    try {
        for (const sql of sentencias) {
            await client.query(sql);
        }
    } finally {
        await client.end();
    }
}

/**
 * Lee las migraciones de Prisma en el orden en que se aplican.
 *
 * @param raiz - Carpeta con una subcarpeta por migración; termina en `/`.
 * @returns El SQL de cada `migration.sql`.
 * @throws Si no se puede leer la carpeta o algún archivo.
 */
async function readMigrations(raiz: URL): Promise<string[]> {
    const entradas = await readdir(raiz, { withFileTypes: true });
    const carpetas = entradas.filter((entrada) => entrada.isDirectory()).map((entrada) => entrada.name);

    return Promise.all(carpetas.sort().map((nombre) => readFile(new URL(`${nombre}/migration.sql`, raiz), 'utf8')));
}

/**
 * Crea una base temporal y única en el servidor de pruebas y le aplica las migraciones del
 * proyecto. La base de desarrollo no se toca. Si las migraciones fallan, borra la base antes de
 * propagar el error. Requiere `pnpm db:up`.
 *
 * @param migraciones - Carpeta de migraciones; por defecto, `prisma/migrations`.
 * @returns La URL de la base temporal, que se borra con `dropPostgresTestDatabase`.
 * @throws Si PostgreSQL no responde, el usuario no puede crear bases, no se pueden leer las
 * migraciones o una falla.
 */
export async function createMigratedTestDatabase(migraciones: URL = CARPETA_MIGRACIONES): Promise<string> {
    const base = setPostgresTestUrl();
    const nombre = `${PREFIJO_TEMPORAL}${randomUUID().slice(0, 8)}`;
    await runSql(base, [`CREATE DATABASE ${nombre}`]);

    const url = new URL(base);
    url.pathname = `/${nombre}`;
    try {
        await runSql(url.href, await readMigrations(migraciones));
    } catch (error) {
        // Quien llama no recibe la URL, así que no podría borrarla
        await dropPostgresTestDatabase(url.href);
        throw error;
    }
    return url.href;
}

/**
 * Impide que una operación destructiva de las pruebas llegue a una base que no es temporal.
 * Se llama antes de borrar una base o de vaciar sus tablas.
 *
 * @param nombre - Nombre de la base.
 * @returns Nada, si el nombre es de una base temporal.
 * @throws Si el nombre no es de una base creada por `createMigratedTestDatabase`.
 */
export function assertTemporaryDatabaseName(nombre: string): void {
    if (!/^prueba_[0-9a-f]{8}$/.test(nombre)) {
        throw new Error(`«${nombre}» no es una base temporal de pruebas: no se toca.`);
    }
}

/**
 * Borra una base temporal, cortando las conexiones que sigan abiertas.
 *
 * @param url - La URL que devolvió `createMigratedTestDatabase`.
 * @returns Una promesa que se resuelve al terminar. Si la base ya no existe, no hace nada.
 * @throws Si la URL no es de una base temporal (para no borrar otra) o PostgreSQL falla.
 */
export async function dropPostgresTestDatabase(url: string): Promise<void> {
    const nombre = new URL(url).pathname.slice(1);
    assertTemporaryDatabaseName(nombre);
    // Desde la base de mantenimiento del mismo servidor: no se puede borrar la base en uso, y
    // DATABASE_URL puede estar apuntando a la temporal
    const mantenimiento = new URL(url);
    mantenimiento.pathname = '/postgres';
    await runSql(mantenimiento.href, [`DROP DATABASE IF EXISTS ${nombre} WITH (FORCE)`]);
}
