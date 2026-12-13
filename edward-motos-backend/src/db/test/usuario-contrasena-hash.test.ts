import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeError } from '../../logging/logger.js';
import { hashPassword } from '../../modules/usuarios/contrasena.js';
import { seedDefaultRoles, seedInitialAdmin, seedPermissions } from '../../seed/seed.js';
import {
    assertTemporaryDatabaseName,
    createMigratedTestDatabase,
    dropPostgresTestDatabase,
} from '../../test-utils/postgres.js';

const NOMBRE_RESTRICCION = 'usuario_contrasena_hash_argon2id_ck';

let url: string;
let prisma: typeof import('../prisma.js').prisma;
let disconnectPrisma: typeof import('../prisma.js').disconnectPrisma;
let rolId: bigint;

/**
 * Inserta un usuario con el hash indicado y datos únicos.
 *
 * @param contrasenaHash - Valor para `contrasenaHash`.
 * @param sufijo - Distingue la identificación y el correo de otros usuarios de la prueba.
 * @returns El usuario creado.
 * @throws Lo que lance Prisma, por ejemplo si la base rechaza el hash.
 */
async function createUserWithHash(contrasenaHash: string, sufijo = 1) {
    return prisma.usuario.create({
        data: {
            nombre: 'Usuario de prueba',
            identificacion: String(1000000 + sufijo),
            correo: `usuario${sufijo}@correo.com`,
            contrasenaHash,
            rolId,
        },
    });
}

describe('restricción de contrasenaHash (RNF03, HT-03)', () => {
    beforeAll(async () => {
        url = await createMigratedTestDatabase();
        // La instancia única de Prisma se importa ya apuntando a la base temporal
        vi.stubEnv('DATABASE_URL', url);
        vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
        ({ prisma, disconnectPrisma } = await import('../prisma.js'));
        await seedPermissions(prisma);
        await seedDefaultRoles(prisma);
        rolId = (await prisma.rol.findFirstOrThrow({ where: { nombre: 'Técnico' } })).id;
    }, 30_000);

    afterAll(async () => {
        await disconnectPrisma?.();
        if (url) {
            await dropPostgresTestDatabase(url);
        }
        vi.unstubAllEnvs();
    });

    beforeEach(async () => {
        // Antes de vaciar la tabla se confirma a qué base está conectado Prisma de verdad
        const [base] = await prisma.$queryRaw<{ nombre: string }[]>`SELECT current_database()::text AS nombre`;
        assertTemporaryDatabaseName(base!.nombre);
        await prisma.$executeRaw`TRUNCATE usuario CASCADE`;
    });

    it('acepta un hash argon2id producido por el sistema, al insertar y al actualizar', async () => {
        const hash = await hashPassword('Temporal.2026');
        const usuario = await createUserWithHash(hash);

        const otro = await hashPassword('Otra.Clave.2027');
        await prisma.usuario.update({ where: { id: usuario.id }, data: { contrasenaHash: otro } });

        await expect(prisma.usuario.findUniqueOrThrow({ where: { id: usuario.id } })).resolves.toMatchObject({
            contrasenaHash: otro,
        });
    });

    it.each([
        ['texto plano', 'Temporal.2026'],
        ['una cadena vacía', ''],
        ['un hash bcrypt', '$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234'],
        ['argon2i, otra variante', '$argon2i$v=19$m=65536,t=3,p=4$L5lRuoJ5jbMx7Npqpdrbqg$mGyYfIEnYohQ1qMHxM1ExIzXrtSs0psynb1KwrjaoxQ'],
        ['el prefijo en mayúsculas', '$ARGON2ID$v=19$m=65536,t=3,p=4$L5lRuoJ5jbMx7Npqpdrbqg$mGyYfIEnYohQ1qMHxM1ExIzXrtSs0psynb1KwrjaoxQ'],
        ['el prefijo precedido de un espacio', ' $argon2id$v=19$m=65536,t=3,p=4$L5lRuoJ5jbMx7Npqpdrbqg$mGyYfIEnYohQ1qMHxM1ExIzXrtSs0psynb1KwrjaoxQ'],
        ['argon2id sin el signo de pesos inicial', 'argon2id$v=19$m=65536,t=3,p=4$L5lRuoJ5jbMx7Npqpdrbqg$mGyYfIEnYohQ1qMHxM1ExIzXrtSs0psynb1KwrjaoxQ'],
    ])('rechaza al insertar %s y no deja ninguna fila', async (_caso, valor) => {
        await expect(createUserWithHash(valor)).rejects.toThrow(NOMBRE_RESTRICCION);

        await expect(prisma.usuario.count()).resolves.toBe(0);
    });

    it.each([
        ['texto plano', 'Nueva.Clave.2028'],
        ['una cadena vacía', ''],
        ['un hash bcrypt', '$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234'],
    ])('rechaza al actualizar con %s y el hash anterior queda intacto', async (_caso, valor) => {
        const hash = await hashPassword('Temporal.2026');
        const usuario = await createUserWithHash(hash);

        await expect(
            prisma.usuario.update({ where: { id: usuario.id }, data: { contrasenaHash: valor } }),
        ).rejects.toThrow(NOMBRE_RESTRICCION);

        await expect(prisma.usuario.findUniqueOrThrow({ where: { id: usuario.id } })).resolves.toMatchObject({
            contrasenaHash: hash,
        });
    });

    it('la restricción tiene el nombre esperado, para reconocerla en los errores', async () => {
        await expect(createUserWithHash('Temporal.2026')).rejects.toThrow(NOMBRE_RESTRICCION);
    });

    it('el error de la base trae la fila rechazada en meta, pero el registro técnico no la serializa', async () => {
        // PostgreSQL pone la fila completa, con el valor en texto plano, en el DETAIL del error: Prisma
        // la deja en `meta` y el serializador de errores del logger no la lee. Si dejara de ser así,
        // una contraseña rechazada por la restricción llegaría al registro técnico
        const valor = ['Secreto', 'En', 'Variable', '9!'].join('.');

        const error = await createUserWithHash(valor).catch((causa: unknown) => causa);

        // Esta primera comprobación es la alarma de una actualización de Prisma: si falla, Prisma ya
        // no deja la fila en `meta` y hay que revisar de dónde sale el detalle antes de tocar nada
        expect(JSON.stringify((error as { meta?: unknown }).meta), 'Prisma cambió dónde deja el DETAIL').toContain(
            valor,
        );
        // Esta es la garantía del producto: lo que se escribe en el log no la trae
        expect(JSON.stringify(serializeError(error)), 'el serializador volcó la contraseña').not.toContain(valor);
    });

    it('el Administrador de la semilla se crea con la restricción activa', async () => {
        const resultado = await seedInitialAdmin(prisma, {
            administrador: {
                ADMIN_NOMBRE: 'Ana Pérez',
                ADMIN_IDENTIFICACION: '1052345678',
                ADMIN_CORREO: 'ana@correo.com',
            },
            esProduccion: false,
        });

        expect(resultado).toMatchObject({ creado: true });
        const usuario = await prisma.usuario.findFirstOrThrow();
        expect(usuario.contrasenaHash.startsWith('$argon2id$')).toBe(true);
    });
});

describe('migración que agrega la restricción, sobre una base con usuarios', () => {
    const CARPETA_MIGRACIONES = path.resolve(fileURLToPath(new URL('../../../prisma/migrations/', import.meta.url)));
    const HASH_ARGON2ID =
        '$argon2id$v=19$m=65536,t=3,p=4$L5lRuoJ5jbMx7Npqpdrbqg$mGyYfIEnYohQ1qMHxM1ExIzXrtSs0psynb1KwrjaoxQ';
    let sinUltima: string;
    let sqlUltima: string;
    let urlBase: string | undefined;

    /**
     * Ejecuta SQL con una conexión propia, que se abre y se cierra en la llamada.
     *
     * @param url - Base a la que se conecta.
     * @param sql - Sentencia a ejecutar, con sus parámetros posicionales.
     * @param valores - Valores de los parámetros.
     * @returns Una promesa que se resuelve al terminar.
     * @throws Lo que lance PostgreSQL, por ejemplo si una restricción rechaza la fila.
     */
    async function runSqlOn(url: string, sql: string, valores: unknown[] = []): Promise<void> {
        const client = new Client({ connectionString: url });
        await client.connect();
        try {
            await client.query(sql, valores);
        } finally {
            await client.end();
        }
    }

    /**
     * Crea una base con todas las migraciones menos la última y le inserta un usuario.
     *
     * @param contrasenaHash - Hash del usuario existente.
     * @returns La URL de la base temporal, ya guardada en `urlBase` para borrarla al terminar.
     * @throws Si falla la creación de la base o la inserción.
     */
    async function createDatabaseWithUser(contrasenaHash: string): Promise<string> {
        urlBase = await createMigratedTestDatabase(pathToFileURL(`${sinUltima}${path.sep}`));
        await runSqlOn(urlBase, `INSERT INTO rol (nombre) VALUES ('Prueba')`);
        await runSqlOn(
            urlBase,
            `INSERT INTO usuario (nombre, identificacion, correo, "contrasenaHash", "rolId")
             SELECT 'Existente', '1000001', 'existente@correo.com', $1, id FROM rol LIMIT 1`,
            [contrasenaHash],
        );
        return urlBase;
    }

    beforeAll(async () => {
        const nombres = (await readdir(CARPETA_MIGRACIONES, { withFileTypes: true }))
            .filter((entrada) => entrada.isDirectory())
            .map((entrada) => entrada.name)
            .sort();
        const ultima = nombres.at(-1)!;
        expect(ultima).toContain('contrasena_hash_argon2id'); // si se agrega otra migración, esta prueba se revisa
        sinUltima = await mkdtemp(path.join(tmpdir(), 'migraciones-'));
        for (const nombre of nombres.slice(0, -1)) {
            await cp(path.join(CARPETA_MIGRACIONES, nombre), path.join(sinUltima, nombre), { recursive: true });
        }
        sqlUltima = await readFile(path.join(CARPETA_MIGRACIONES, ultima, 'migration.sql'), 'utf8');
    });

    afterAll(async () => {
        await rm(sinUltima, { recursive: true, force: true });
    });

    afterEach(async () => {
        if (urlBase) {
            await dropPostgresTestDatabase(urlBase);
            urlBase = undefined;
        }
    });

    it('se aplica sin error y sin modificar a un usuario que ya tiene un hash argon2id', async () => {
        const url = await createDatabaseWithUser(HASH_ARGON2ID);

        await expect(runSqlOn(url, sqlUltima)).resolves.toBeUndefined();

        const client = new Client({ connectionString: url });
        await client.connect();
        try {
            const { rows } = await client.query('SELECT "contrasenaHash" FROM usuario');
            expect(rows).toEqual([{ contrasenaHash: HASH_ARGON2ID }]);
        } finally {
            await client.end();
        }
    }, 30_000);

    it('falla, avisando de la restricción, si ya hay un usuario con un hash que no es argon2id', async () => {
        const url = await createDatabaseWithUser('Texto.Plano.1!');

        await expect(runSqlOn(url, sqlUltima)).rejects.toThrow(NOMBRE_RESTRICCION);
    }, 30_000);
});
