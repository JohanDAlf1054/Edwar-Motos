import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { generateAgeKeyPair, type AgeKeyPair } from '../../test-utils/age.js';
import { CONTENEDOR_POSTGRES, execInContainer } from '../../test-utils/docker.js';
import { createMigratedTestDatabase, dropPostgresTestDatabase, setPostgresTestUrl } from '../../test-utils/postgres.js';
import {
    createOutputFolder,
    prepareRespaldosContainer,
    runRespaldoScript,
    type RespaldosContainerPaths,
} from '../../test-utils/respaldos.js';

// Preparar age y las bases tarda más que los 5 s por defecto, y cada script hace varias llamadas a docker
vi.setConfig({ testTimeout: 90_000, hookTimeout: 180_000 });

const SCRIPT_RESPALDAR = 'respaldar-postgres.sh';
const SCRIPT_RESTAURAR = 'restaurar-postgres.sh';
const NOMBRE_CON_TILDES = 'Ñandú Peña Núñez';
const CONTRASENA_SECRETA = 'secreto-que-no-debe-salir-88';

// Carpeta propia en el contenedor: respaldos-postgres.test.ts usa /tmp/respaldos al mismo tiempo
const CARPETA = '/tmp/respaldos-restaurar';

let rutas: RespaldosContainerPaths;
let principal: AgeKeyPair;
let otra: AgeKeyPair;
let urlOrigen: string; // base de origen vista desde el equipo
let copia: string; // copia cifrada de la base de origen, dentro del contenedor
const destinos: string[] = []; // bases de destino creadas, para borrarlas al final

/**
 * Convierte una URL de una base de pruebas, vista desde el equipo (puerto 5433), en la que ve el
 * contenedor de PostgreSQL por dentro (puerto 5432).
 *
 * @param url - URL de una base de `infra/docker-compose.yml`, vista desde el equipo.
 * @param cambios - Partes de la URL que se reemplazan (puerto, contraseña, nombre de la base).
 * @returns La URL para usar dentro del contenedor.
 */
function toContainerUrl(url: string, cambios: { puerto?: string; clave?: string; base?: string } = {}): string {
    const copiaUrl = new URL(url);
    copiaUrl.hostname = 'localhost';
    copiaUrl.port = cambios.puerto ?? '5432';
    if (cambios.clave !== undefined) copiaUrl.password = cambios.clave;
    if (cambios.base !== undefined) copiaUrl.pathname = `/${cambios.base}`;
    return copiaUrl.href;
}

/**
 * Ejecuta una consulta en una base y cierra la conexión.
 *
 * @param url - Base a la que se conecta, vista desde el equipo.
 * @param sql - Sentencia SQL.
 * @returns Las filas devueltas.
 * @throws Si no se puede conectar o la sentencia falla.
 */
async function query(url: string, sql: string): Promise<Record<string, unknown>[]> {
    const client = new Client({ connectionString: url });
    await client.connect();
    try {
        return (await client.query(sql)).rows;
    } finally {
        await client.end();
    }
}

/**
 * Crea una base vacía, con nombre de base temporal, para restaurar en ella.
 *
 * @returns La URL de la base, vista desde el equipo.
 * @throws Si PostgreSQL no responde o el usuario no puede crear bases.
 */
async function createEmptyDatabase(): Promise<string> {
    const base = setPostgresTestUrl();
    const nombre = `prueba_${randomUUID().slice(0, 8)}`;
    await query(base, `CREATE DATABASE ${nombre}`);
    const url = new URL(base);
    url.pathname = `/${nombre}`;
    destinos.push(url.href);
    return url.href;
}

/**
 * Describe una base para compararla con otra: tablas, columnas (con las generadas y las de
 * identidad), índices, restricciones y el contenido de todas las filas.
 *
 * @param url - Base que se describe, vista desde el equipo.
 * @returns Un objeto que dos bases iguales producen igual.
 */
async function describeDatabase(url: string): Promise<Record<string, unknown>> {
    const tablas = (
        await query(
            url,
            `SELECT c.relname AS nombre FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`,
        )
    ).map((fila) => fila.nombre as string);

    const columnas = await query(
        url,
        `SELECT c.relname AS tabla, a.attname AS columna, format_type(a.atttypid, a.atttypmod) AS tipo,
                a.attnotnull AS no_nula, a.attgenerated AS generada, a.attidentity AS identidad
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1, 2`,
    );
    const indices = await query(url, `SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`);
    const restricciones = await query(
        url,
        `SELECT conrelid::regclass::text AS tabla, conname, pg_get_constraintdef(oid) AS definicion
         FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`,
    );
    const filas: Record<string, unknown[]> = {};
    for (const tabla of tablas) {
        filas[tabla] = await query(url, `SELECT * FROM "${tabla}" ORDER BY 1`);
    }
    return { tablas, columnas, indices, restricciones, filas };
}

/**
 * Cuenta las tablas y vistas que hay en la base, fuera de los esquemas del sistema.
 *
 * @param url - Base que se consulta, vista desde el equipo.
 * @returns El número de objetos.
 */
async function countObjects(url: string): Promise<number> {
    const [fila] = await query(
        url,
        `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_toast'
           AND c.relkind IN ('r', 'p', 'v', 'm', 'f')`,
    );
    return (fila as { n: number }).n;
}

/**
 * Ejecuta el script de restauración.
 *
 * @param destino - URL del destino, vista desde el equipo (se traduce a la del contenedor).
 * @param archivo - Ruta de la copia dentro del contenedor; `null` no pasa ningún argumento.
 * @param cambios - Variables que reemplazan a las válidas; `undefined` la quita.
 * @returns El resultado del script.
 */
async function runRestore(
    destino: string,
    archivo: string | null = copia,
    cambios: Record<string, string | undefined> = {},
) {
    const env: Record<string, string> = {
        RESTAURAR_DATABASE_URL: toContainerUrl(destino),
        RESTAURAR_IDENTIDAD: principal.identityPath,
    };
    for (const [nombre, valor] of Object.entries(cambios)) {
        if (valor === undefined) delete env[nombre];
        else env[nombre] = valor;
    }
    return runRespaldoScript(CONTENEDOR_POSTGRES, rutas, SCRIPT_RESTAURAR, env, {
        argumentos: archivo === null ? [] : [archivo],
    });
}

/**
 * Lee la línea de la clave privada de un archivo de identidad del contenedor.
 *
 * @param par - Par de claves cuyo archivo se lee.
 * @returns La línea `AGE-SECRET-KEY-...`.
 */
async function readSecretKey(par: AgeKeyPair): Promise<string> {
    const { stdout } = await execInContainer(CONTENEDOR_POSTGRES, ['cat', par.identityPath]);
    return /^AGE-SECRET-KEY-.+$/m.exec(stdout)?.[0] ?? '';
}

beforeAll(async () => {
    rutas = await prepareRespaldosContainer(CONTENEDOR_POSTGRES, CARPETA);
    principal = await generateAgeKeyPair(CONTENEDOR_POSTGRES, 'principal', { carpeta: CARPETA });
    otra = await generateAgeKeyPair(CONTENEDOR_POSTGRES, 'otra', { carpeta: CARPETA });

    urlOrigen = await createMigratedTestDatabase();
    await query(
        urlOrigen,
        `INSERT INTO cliente (nombre, identificacion, "telefonoPrincipal") VALUES
            ('${NOMBRE_CON_TILDES}', '1234567', '3001234567'),
            ('Ana Rodríguez', '7654321', '3109876543')`,
    );

    const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'origen');
    const resultado = await runRespaldoScript(CONTENEDOR_POSTGRES, rutas, SCRIPT_RESPALDAR, {
        DATABASE_URL: toContainerUrl(urlOrigen),
        RESPALDOS_DIR: salida,
        RESPALDOS_DESTINATARIO: principal.recipient,
    });
    const anunciada = /^Copia creada: (.+)$/m.exec(resultado.stdout)?.[1];
    if (resultado.code !== 0 || !anunciada) throw new Error(`No se pudo crear la copia de prueba: ${resultado.stderr}`);
    copia = anunciada;
});

afterAll(async () => {
    await Promise.all([urlOrigen, ...destinos].filter(Boolean).map((url) => dropPostgresTestDatabase(url).catch(() => undefined)));
    await execInContainer(CONTENEDOR_POSTGRES, ['rm', '-rf', CARPETA], { check: false });
});

describe('restaurar-postgres.sh: ida y vuelta', () => {
    it('restaura en una base vacía el mismo esquema, restricciones, índices y filas', async () => {
        const destino = await createEmptyDatabase();

        const resultado = await runRestore(destino);

        expect(resultado.code).toBe(0);
        expect(resultado.stdout).toContain('Restauración completa');
        const original = await describeDatabase(urlOrigen);
        const restaurada = await describeDatabase(destino);
        expect(restaurada).toEqual(original);

        // Y no es una comparación vacía: están las tablas del esquema y los datos sembrados
        expect((original.tablas as string[]).length).toBeGreaterThan(8);
        expect(JSON.stringify((original.filas as Record<string, unknown[]>).cliente)).toContain(NOMBRE_CON_TILDES);
    });

    it('conserva los valores con tildes y ñ, la columna generada y la de identidad', async () => {
        const destino = await createEmptyDatabase();
        await runRestore(destino);

        const clientes = await query(destino, `SELECT nombre, "textoBusqueda" FROM cliente ORDER BY id`);
        const generada = await query(
            destino,
            `SELECT attgenerated AS g, attidentity AS i FROM pg_attribute
             WHERE attrelid = 'cliente'::regclass AND attname IN ('textoBusqueda', 'id') ORDER BY attname DESC`,
        );

        expect(clientes[0]?.nombre).toBe(NOMBRE_CON_TILDES);
        // La columna generada se volvió a calcular: sin tildes y en minúsculas
        expect(clientes[0]?.textoBusqueda).toContain('nandu pena nunez');
        expect(generada).toEqual([{ g: 's', i: '' }, { g: '', i: 'a' }]);
    });

    it('deja la base utilizable: la secuencia de identidad sigue donde iba', async () => {
        const destino = await createEmptyDatabase();
        await runRestore(destino);

        await query(destino, `INSERT INTO cliente (nombre, identificacion, "telefonoPrincipal") VALUES ('Nuevo', '1111111', '3000000000')`);
        const [ultimo] = await query(destino, `SELECT max(id)::int AS id, count(*)::int AS n FROM cliente`);

        expect(ultimo).toEqual({ id: 3, n: 3 });
    });

    it('no modifica la copia ni la base de origen', async () => {
        const antes = await describeDatabase(urlOrigen);
        const hashAntes = await execInContainer(CONTENEDOR_POSTGRES, ['sha256sum', copia]);

        await runRestore(await createEmptyDatabase());

        expect(await describeDatabase(urlOrigen)).toEqual(antes);
        expect((await execInContainer(CONTENEDOR_POSTGRES, ['sha256sum', copia])).stdout).toBe(hashAntes.stdout);
    });
});

describe('restaurar-postgres.sh: URL y ruta de la copia', () => {
    it.each(['?schema=public', '?schema=public&connect_timeout=5', '?connect_timeout=5&schema=public'])(
        'quita el parámetro schema de Prisma antes de conectarse (%s)',
        async (parametros) => {
            const destino = await createEmptyDatabase();

            const resultado = await runRestore(destino, copia, {
                RESTAURAR_DATABASE_URL: `${toContainerUrl(destino)}${parametros}`,
            });

            expect(resultado.code).toBe(0);
            expect(await describeDatabase(destino)).toEqual(await describeDatabase(urlOrigen));
        },
    );

    it('restaura una copia indicada con una ruta relativa que empieza por un guion', async () => {
        const destino = await createEmptyDatabase();
        await execInContainer(CONTENEDOR_POSTGRES, ['cp', '--', copia, `${CARPETA}/-copia.age`]);

        const resultado = await runRespaldoScript(
            CONTENEDOR_POSTGRES,
            rutas,
            SCRIPT_RESTAURAR,
            { RESTAURAR_DATABASE_URL: toContainerUrl(destino), RESTAURAR_IDENTIDAD: principal.identityPath },
            { argumentos: ['-copia.age'], carpetaTrabajo: CARPETA },
        );

        expect(resultado.code).toBe(0);
        expect(await describeDatabase(destino)).toEqual(await describeDatabase(urlOrigen));
    });
});

describe('restaurar-postgres.sh: errores', () => {
    it('se niega a restaurar sobre una base que ya tiene tablas y no la modifica', async () => {
        const destino = await createEmptyDatabase();
        expect((await runRestore(destino)).code).toBe(0);
        const antes = await describeDatabase(destino);

        const segunda = await runRestore(destino);

        expect(segunda.code).not.toBe(0);
        expect(segunda.stderr).toContain('la base de destino no está vacía');
        expect(await describeDatabase(destino)).toEqual(antes);
    });

    it('se niega a restaurar sobre una base con una sola tabla ajena', async () => {
        const destino = await createEmptyDatabase();
        await query(destino, `CREATE TABLE ajena (id int)`);

        const resultado = await runRestore(destino);

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('no está vacía');
        expect(await countObjects(destino)).toBe(1);
    });

    it('con una clave privada equivocada falla y no deja ninguna tabla en el destino', async () => {
        const destino = await createEmptyDatabase();

        const resultado = await runRestore(destino, copia, { RESTAURAR_IDENTIDAD: otra.identityPath });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('no se pudo descifrar la copia');
        expect(await countObjects(destino)).toBe(0);
        const secretas = [await readSecretKey(principal), await readSecretKey(otra)];
        for (const secreta of secretas) {
            expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(secreta);
        }
    });

    it('con un archivo sin cifrar falla y no toca el destino', async () => {
        const destino = await createEmptyDatabase();
        const sinCifrar = `${CARPETA}/sin-cifrar.dump`;
        await execInContainer(CONTENEDOR_POSTGRES, [
            'pg_dump',
            '--format=custom',
            `--file=${sinCifrar}`,
            `--dbname=${toContainerUrl(urlOrigen)}`,
        ]);

        const resultado = await runRestore(destino, sinCifrar);

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('no se pudo descifrar la copia');
        expect(await countObjects(destino)).toBe(0);
    });

    it('con un archivo cifrado que no es una copia de PostgreSQL falla y no toca el destino', async () => {
        const destino = await createEmptyDatabase();
        const basura = `${CARPETA}/basura.age`;
        await execInContainer(
            CONTENEDOR_POSTGRES,
            ['bash', '-c', `${rutas.bin}/age -r ${principal.recipient} -o ${basura}`],
            { input: 'esto no es una copia de pg_dump' },
        );

        const resultado = await runRestore(destino, basura);

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('pg_restore falló');
        expect(await countObjects(destino)).toBe(0);
    });

    it('con una copia truncada falla y no deja la restauración a medias', async () => {
        const destino = await createEmptyDatabase();
        const truncada = `${CARPETA}/truncada.age`;
        await execInContainer(CONTENEDOR_POSTGRES, ['bash', '-c', `head -c 3000 "${copia}" > "${truncada}"`]);

        const resultado = await runRestore(destino, truncada);

        expect(resultado.code).not.toBe(0);
        expect(await countObjects(destino)).toBe(0);
    });

    it('se niega si el archivo de la copia no existe', async () => {
        const destino = await createEmptyDatabase();

        const resultado = await runRestore(destino, `${CARPETA}/no-existe.dump.age`);

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('la copia no existe o no se puede leer');
        expect(await countObjects(destino)).toBe(0);
    });

    it('se niega si no se indica la copia', async () => {
        const resultado = await runRestore(await createEmptyDatabase(), null);

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('uso: restaurar-postgres.sh');
    });

    it.each(['RESTAURAR_DATABASE_URL', 'RESTAURAR_IDENTIDAD'])('se niega, nombrando la variable, si falta %s', async (variable) => {
        const resultado = await runRestore(await createEmptyDatabase(), copia, { [variable]: undefined });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain(`falta la variable ${variable}`);
    });

    it('falla antes de conectarse si la clave privada no existe o no es un archivo', async () => {
        const destino = await createEmptyDatabase();
        for (const identidad of [`${CARPETA}/no-existe.txt`, `${CARPETA}/claves`]) {
            const resultado = await runRestore(destino, copia, {
                RESTAURAR_IDENTIDAD: identidad,
                // La base está caída a propósito: si intentara conectarse, el error sería otro
                RESTAURAR_DATABASE_URL: toContainerUrl(destino, { puerto: '1' }),
            });

            expect(resultado.code).not.toBe(0);
            expect(resultado.stderr).toContain('RESTAURAR_IDENTIDAD no apunta a un archivo legible');
            expect(resultado.stderr).not.toContain('conectar');
        }
    });

    it('falla sin imprimir la contraseña si el destino no responde o la base no existe', async () => {
        const destino = await createEmptyDatabase();
        const urls = [
            toContainerUrl(destino, { puerto: '1', clave: CONTRASENA_SECRETA }),
            toContainerUrl(destino, { clave: CONTRASENA_SECRETA, base: 'base_que_no_existe' }),
        ];

        for (const url of urls) {
            const resultado = await runRestore(destino, copia, { RESTAURAR_DATABASE_URL: url });

            expect(resultado.code).not.toBe(0);
            expect(resultado.stderr).toContain('no se pudo conectar a PostgreSQL');
            expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(CONTRASENA_SECRETA);
        }
    });
});
