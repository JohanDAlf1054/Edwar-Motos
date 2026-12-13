import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { generateAgeKeyPair, type AgeKeyPair } from '../../test-utils/age.js';
import { copyFromContainer, CONTENEDOR_POSTGRES, execInContainer } from '../../test-utils/docker.js';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../test-utils/postgres.js';
import {
    createFakeProgram,
    createOutputFolder,
    hashContainerFile,
    listContainerFolder,
    prepareRespaldosContainer,
    runRespaldoScript,
    type RespaldosContainerPaths,
} from '../../test-utils/respaldos.js';

// Preparar age y las bases tarda más que los 5 s por defecto, y cada script hace varias llamadas a docker
vi.setConfig({ testTimeout: 90_000, hookTimeout: 180_000 });

const SCRIPT_RESPALDAR = 'respaldar-postgres.sh';
const NOMBRE_CON_TILDES = 'Ñandú Peña Núñez';
const CONTRASENA_SECRETA = 'secreto-que-no-debe-salir-77';
const PATRON_ARCHIVO = /^postgres-\d{8}T\d{6}Z\.dump\.age$/;

let rutas: RespaldosContainerPaths;
let principal: AgeKeyPair;
let otra: AgeKeyPair;
let urlBase: string; // vista desde el equipo, para sembrar y consultar
let urlContenedor: string; // la misma base vista desde dentro del contenedor de PostgreSQL
let carpetaLocal: string;

/**
 * Convierte una URL de la base de pruebas, vista desde el equipo (puerto 5433), en la que ve el
 * contenedor de PostgreSQL por dentro (puerto 5432).
 *
 * @param url - URL de una base de `infra/docker-compose.yml`, vista desde el equipo.
 * @param cambios - Partes de la URL que se reemplazan (puerto, contraseña, nombre de la base).
 * @returns La URL para usar dentro del contenedor.
 */
function toContainerUrl(url: string, cambios: { puerto?: string; clave?: string; base?: string } = {}): string {
    const copia = new URL(url);
    copia.hostname = 'localhost';
    copia.port = cambios.puerto ?? '5432';
    if (cambios.clave !== undefined) copia.password = cambios.clave;
    if (cambios.base !== undefined) copia.pathname = `/${cambios.base}`;
    return copia.href;
}

/**
 * Ejecuta una consulta en la base de origen de las pruebas y cierra la conexión.
 *
 * @param sql - Sentencia SQL.
 * @returns Las filas devueltas.
 * @throws Si no se puede conectar o la sentencia falla.
 */
async function query(sql: string): Promise<Record<string, unknown>[]> {
    const client = new Client({ connectionString: urlBase });
    await client.connect();
    try {
        return (await client.query(sql)).rows;
    } finally {
        await client.end();
    }
}

/**
 * Resume el contenido de la base de origen para comprobar que la copia no la modificó.
 *
 * @returns Una cadena con el número de clientes y un hash de sus datos.
 */
async function summarizeSource(): Promise<string> {
    const filas = await query(
        `SELECT count(*)::text AS n, coalesce(md5(string_agg(nombre || identificacion || "textoBusqueda", ',' ORDER BY id)), '') AS hash FROM cliente`,
    );
    return JSON.stringify(filas[0]);
}

/**
 * Ejecuta la copia de PostgreSQL con las variables válidas, cambiando solo lo que se indique.
 *
 * @param salida - Carpeta de salida dentro del contenedor.
 * @param cambios - Variables que reemplazan a las válidas; `undefined` la quita.
 * @param opciones - Usuario y carpetas extra del `PATH`.
 * @returns El resultado del script.
 */
async function runBackup(
    salida: string,
    cambios: Record<string, string | undefined> = {},
    opciones: { user?: string; pathExtra?: string[]; carpetaTrabajo?: string } = {},
) {
    const env: Record<string, string> = {
        DATABASE_URL: urlContenedor,
        RESPALDOS_DIR: salida,
        RESPALDOS_DESTINATARIO: principal.recipient,
    };
    for (const [nombre, valor] of Object.entries(cambios)) {
        if (valor === undefined) delete env[nombre];
        else env[nombre] = valor;
    }
    return runRespaldoScript(CONTENEDOR_POSTGRES, rutas, SCRIPT_RESPALDAR, env, opciones);
}

/**
 * Obtiene la ruta del archivo que el script anuncia al terminar bien.
 *
 * @param stdout - Salida estándar del script.
 * @returns La ruta, dentro del contenedor.
 * @throws Si el script no anunció ninguna copia.
 */
function parseBackupPath(stdout: string): string {
    const coincidencia = /^Copia creada: (.+)$/m.exec(stdout);
    if (!coincidencia?.[1]) throw new Error(`El script no anunció una copia. Salida: ${stdout}`);
    return coincidencia[1];
}

beforeAll(async () => {
    rutas = await prepareRespaldosContainer(CONTENEDOR_POSTGRES);
    principal = await generateAgeKeyPair(CONTENEDOR_POSTGRES, 'principal', { carpeta: rutas.carpeta });
    otra = await generateAgeKeyPair(CONTENEDOR_POSTGRES, 'otra', { carpeta: rutas.carpeta });
    carpetaLocal = await mkdtemp(join(tmpdir(), 'respaldos-pg-'));

    urlBase = await createMigratedTestDatabase();
    urlContenedor = toContainerUrl(urlBase);
    await query(
        `INSERT INTO cliente (nombre, identificacion, "telefonoPrincipal") VALUES
            ('${NOMBRE_CON_TILDES}', '1234567', '3001234567'),
            ('Ana Rodríguez', '7654321', '3109876543')`,
    );
});

afterAll(async () => {
    await dropPostgresTestDatabase(urlBase).catch(() => undefined);
    await execInContainer(CONTENEDOR_POSTGRES, ['rm', '-rf', rutas.carpeta], { check: false });
    await rm(carpetaLocal, { recursive: true, force: true });
});

describe('respaldar-postgres.sh: copia', () => {
    it('crea una copia cifrada con la fecha UTC en el nombre y no modifica la base de origen', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'normal');
        const antes = await summarizeSource();
        const inicio = Date.now();

        const resultado = await runBackup(salida);

        expect(resultado.code).toBe(0);
        const archivo = parseBackupPath(resultado.stdout);
        const nombres = await listContainerFolder(CONTENEDOR_POSTGRES, salida);
        expect(nombres).toHaveLength(1);
        expect(nombres[0]).toMatch(PATRON_ARCHIVO);
        expect(archivo).toBe(`${salida}/${nombres[0]}`);

        // La hora del nombre es UTC y es de ahora
        const [, fecha] = /^postgres-(\d{8}T\d{6}Z)\./.exec(nombres[0] as string) ?? [];
        const iso = `${fecha?.slice(0, 4)}-${fecha?.slice(4, 6)}-${fecha?.slice(6, 8)}T${fecha?.slice(9, 11)}:${fecha?.slice(11, 13)}:${fecha?.slice(13, 15)}Z`;
        expect(Math.abs(new Date(iso).getTime() - inicio)).toBeLessThan(2 * 60_000);

        // Solo el dueño puede leerla
        const modo = await execInContainer(CONTENEDOR_POSTGRES, ['stat', '-c', '%a', archivo]);
        expect(modo.stdout.trim()).toBe('600');
        expect(await summarizeSource()).toBe(antes);
    });

    it('queda cifrada: tiene la cabecera de age y no deja ver el formato de PostgreSQL ni los datos', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'cifrada');
        const archivo = parseBackupPath((await runBackup(salida)).stdout);
        const local = join(carpetaLocal, 'cifrada.dump.age');
        await copyFromContainer(CONTENEDOR_POSTGRES, archivo, local);

        const bytes = await readFile(local);

        expect(bytes.subarray(0, 21).toString('latin1')).toBe('age-encryption.org/v1');
        expect(bytes.includes(Buffer.from('PGDMP'))).toBe(false);
        expect(bytes.includes(Buffer.from('Ñandú'))).toBe(false);
        expect(bytes.includes(Buffer.from('cliente'))).toBe(false);
        // Ni siquiera un pedazo del nombre sin tildes
        expect(bytes.toString('latin1')).not.toContain('Nandu');
    });

    it('solo la clave privada correspondiente la abre, y adentro están los datos', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'abre');
        const archivo = parseBackupPath((await runBackup(salida)).stdout);
        const abrir = (identidad: string) =>
            execInContainer(
                CONTENEDOR_POSTGRES,
                ['bash', '-c', `set -o pipefail; ${rutas.bin}/age -d -i ${identidad} ${archivo} | pg_restore --data-only --table=cliente -f -`],
                { check: false },
            );

        const conLaCorrecta = await abrir(principal.identityPath);
        const conOtra = await abrir(otra.identityPath);

        expect(conLaCorrecta.code).toBe(0);
        expect(conLaCorrecta.stdout).toContain(NOMBRE_CON_TILDES);
        expect(conOtra.code).not.toBe(0);
        expect(conOtra.stdout).not.toContain(NOMBRE_CON_TILDES);
    });

    it('acepta una clave pública X25519 clásica además de la híbrida', async () => {
        const clasica = await generateAgeKeyPair(CONTENEDOR_POSTGRES, 'clasica', { clasica: true, carpeta: rutas.carpeta });
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'clasica');

        const resultado = await runBackup(salida, { RESPALDOS_DESTINATARIO: clasica.recipient });

        expect(resultado.code).toBe(0);
        const abrir = await execInContainer(
            CONTENEDOR_POSTGRES,
            ['bash', '-c', `${rutas.bin}/age -d -i ${clasica.identityPath} ${parseBackupPath(resultado.stdout)} | pg_restore --list`],
            { check: false },
        );
        expect(abrir.code).toBe(0);
    });

    it('dos copias con segundos de diferencia quedan en archivos distintos y la primera no se toca', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'dos');
        const primera = parseBackupPath((await runBackup(salida)).stdout);
        const hashPrimera = await hashContainerFile(CONTENEDOR_POSTGRES, primera);
        await execInContainer(CONTENEDOR_POSTGRES, ['sleep', '1.1']);

        const segunda = await runBackup(salida);

        expect(segunda.code).toBe(0);
        const nombres = await listContainerFolder(CONTENEDOR_POSTGRES, salida);
        expect(nombres).toHaveLength(2);
        expect(nombres.every((nombre) => PATRON_ARCHIVO.test(nombre))).toBe(true);
        expect(await hashContainerFile(CONTENEDOR_POSTGRES, primera)).toBe(hashPrimera);
    });

    it('no sobrescribe una copia que ya tiene ese nombre', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'mismo-nombre');
        const reloj = await createFakeProgram(
            CONTENEDOR_POSTGRES,
            `${rutas.carpeta}/falso-reloj`,
            'date',
            'echo 20260101T000000Z',
        );
        const primera = await runBackup(salida, {}, { pathExtra: [reloj] });
        const archivo = parseBackupPath(primera.stdout);
        const hashAntes = await hashContainerFile(CONTENEDOR_POSTGRES, archivo);

        const segunda = await runBackup(salida, {}, { pathExtra: [reloj] });

        expect(segunda.code).not.toBe(0);
        expect(segunda.stderr).toContain('ya existe');
        expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toEqual(['postgres-20260101T000000Z.dump.age']);
        expect(await hashContainerFile(CONTENEDOR_POSTGRES, archivo)).toBe(hashAntes);
    });

    it('dos copias simultáneas con el mismo nombre dejan una sola copia, íntegra y sin temporales', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'simultaneas');
        const reloj = await createFakeProgram(CONTENEDOR_POSTGRES, `${rutas.carpeta}/falso-reloj-simultaneas`, 'date', 'echo 20260101T000000Z');

        const [a, b] = await Promise.all([
            runBackup(salida, {}, { pathExtra: [reloj] }),
            runBackup(salida, {}, { pathExtra: [reloj] }),
        ]);

        expect([a.code, b.code].filter((codigo) => codigo === 0)).toHaveLength(1);
        const fallida = a.code === 0 ? b : a;
        expect(fallida.code).not.toBe(0);
        expect(fallida.stderr).toContain('ya existe');
        expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toEqual(['postgres-20260101T000000Z.dump.age']);
        const cabecera = await execInContainer(CONTENEDOR_POSTGRES, ['head', '-c', '21', `${salida}/postgres-20260101T000000Z.dump.age`]);
        expect(cabecera.stdout).toBe('age-encryption.org/v1');
    });
});

describe('respaldar-postgres.sh: URL y carpeta de destino', () => {
    it.each(['?schema=public', '?schema=public&connect_timeout=5', '?connect_timeout=5&schema=public'])(
        'quita el parámetro schema de Prisma antes de conectarse (%s)',
        async (parametros) => {
            const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'schema');

            const resultado = await runBackup(salida, { DATABASE_URL: `${urlContenedor}${parametros}` });

            expect(resultado.code).toBe(0);
            expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toHaveLength(1);
        },
    );

    it('acepta una carpeta de destino relativa que empieza por un guion', async () => {
        const trabajo = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'relativa');
        await execInContainer(CONTENEDOR_POSTGRES, ['mkdir', '--', `${trabajo}/-guion`]);

        const resultado = await runBackup('-guion', {}, { carpetaTrabajo: trabajo });

        expect(resultado.code).toBe(0);
        expect(await listContainerFolder(CONTENEDOR_POSTGRES, `${trabajo}/-guion`)).toHaveLength(1);
    });
});

describe('respaldar-postgres.sh: errores', () => {
    it('falla sin dejar archivos si la base no responde, y no imprime la contraseña', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'inalcanzable');

        const resultado = await runBackup(salida, {
            DATABASE_URL: toContainerUrl(urlBase, { puerto: '1', clave: CONTRASENA_SECRETA }),
        });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('no se pudo conectar a PostgreSQL');
        expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(CONTRASENA_SECRETA);
        expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toEqual([]);
    });

    it('falla sin dejar archivos si la base no existe, y no imprime la contraseña', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'sin-base');

        const resultado = await runBackup(salida, {
            DATABASE_URL: toContainerUrl(urlBase, { clave: CONTRASENA_SECRETA, base: 'base_que_no_existe' }),
        });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('base_que_no_existe');
        expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(CONTRASENA_SECRETA);
        expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toEqual([]);
    });

    it('se niega si la carpeta de destino no existe', async () => {
        const resultado = await runBackup(`${rutas.carpeta}/no-existe`);

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('RESPALDOS_DIR no existe o no se puede escribir');
    });

    it('se niega si la carpeta de destino es un archivo', async () => {
        const archivo = `${rutas.carpeta}/es-un-archivo`;
        await execInContainer(CONTENEDOR_POSTGRES, ['touch', archivo]);

        const resultado = await runBackup(archivo);

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('RESPALDOS_DIR');
    });

    it('se niega si el usuario no puede escribir en la carpeta de destino', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'solo-lectura');
        await execInContainer(CONTENEDOR_POSTGRES, ['chmod', '555', salida]);

        const resultado = await runBackup(salida, {}, { user: 'postgres' });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('RESPALDOS_DIR no existe o no se puede escribir');
        expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toEqual([]);
    });

    it.each(['DATABASE_URL', 'RESPALDOS_DIR', 'RESPALDOS_DESTINATARIO'])(
        'se niega, nombrando la variable, si falta %s',
        async (variable) => {
            const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, `sin-${variable}`);

            const resultado = await runBackup(salida, { [variable]: undefined });

            expect(resultado.code).not.toBe(0);
            expect(resultado.stderr).toContain(`falta la variable ${variable}`);
            expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toEqual([]);
        },
    );

    it('trata una variable vacía como faltante y nombra todas las que faltan', async () => {
        const resultado = await runBackup(`${rutas.carpeta}/x`, {
            DATABASE_URL: '',
            RESPALDOS_DESTINATARIO: '',
        });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('falta la variable DATABASE_URL RESPALDOS_DESTINATARIO');
    });

    describe('destinatario inválido', () => {
        const casos: [string, () => Promise<string>][] = [
            ['un texto cualquiera', async () => 'esto-no-es-una-clave'],
            [
                'una clave privada',
                async () => {
                    const { stdout } = await execInContainer(CONTENEDOR_POSTGRES, ['cat', principal.identityPath]);
                    return /^AGE-SECRET-KEY-.+$/m.exec(stdout)?.[0] ?? '';
                },
            ],
            ['una clave pública truncada', async () => principal.recipient.slice(0, 40)],
        ];

        it.each(casos)('falla antes de conectarse, sin dejar archivos y sin imprimir el valor: %s', async (_nombre, obtener) => {
            const valor = await obtener();
            expect(valor).not.toBe('');
            const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'destinatario-invalido');

            // La base está caída a propósito: si el script intentara conectarse, el error sería otro
            const resultado = await runBackup(salida, {
                RESPALDOS_DESTINATARIO: valor,
                DATABASE_URL: toContainerUrl(urlBase, { puerto: '1' }),
            });

            expect(resultado.code).not.toBe(0);
            expect(resultado.stderr).toContain('RESPALDOS_DESTINATARIO no es una clave pública de age válida');
            expect(resultado.stderr).not.toContain('conectar');
            expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(valor);
            expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toEqual([]);
        });
    });
});

describe('respaldar-postgres.sh: fallos durante la copia', () => {
    it('no deja restos si pg_dump falla a mitad, y no toca las copias anteriores', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'pg-dump-falla');
        const anterior = parseBackupPath((await runBackup(salida)).stdout);
        const hashAnterior = await hashContainerFile(CONTENEDOR_POSTGRES, anterior);
        const nombreAnterior = (await listContainerFolder(CONTENEDOR_POSTGRES, salida))[0];
        await execInContainer(CONTENEDOR_POSTGRES, ['sleep', '1.1']);
        const falso = await createFakeProgram(
            CONTENEDOR_POSTGRES,
            `${rutas.carpeta}/falso-pg-dump`,
            'pg_dump',
            "printf 'PGDMP-parcial'; echo 'pg_dump: error de mentira' >&2; exit 1",
        );

        const resultado = await runBackup(salida, {}, { pathExtra: [falso] });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('la copia falló');
        expect(resultado.stderr).toContain('error de mentira');
        expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toEqual([nombreAnterior]);
        expect(await hashContainerFile(CONTENEDOR_POSTGRES, anterior)).toBe(hashAnterior);
    });

    it('no deja el archivo si el cifrado produce algo sin la cabecera de age', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'sin-cabecera');
        const falso = await createFakeProgram(
            CONTENEDOR_POSTGRES,
            `${rutas.carpeta}/falso-age`,
            'age',
            'salida=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && salida="$2"; shift; done; cat >/dev/null; [ -z "$salida" ] || printf "contenido-sin-cabecera" > "$salida"',
        );

        const resultado = await runBackup(salida, {}, { pathExtra: [falso] });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('vacío o sin la cabecera de age');
        expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toEqual([]);
    });

    it('no deja el archivo si el cifrado produce un archivo vacío', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'vacio');
        const falso = await createFakeProgram(
            CONTENEDOR_POSTGRES,
            `${rutas.carpeta}/falso-age-vacio`,
            'age',
            'salida=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && salida="$2"; shift; done; cat >/dev/null; [ -z "$salida" ] || : > "$salida"',
        );

        const resultado = await runBackup(salida, {}, { pathExtra: [falso] });

        expect(resultado.code).not.toBe(0);
        expect(await listContainerFolder(CONTENEDOR_POSTGRES, salida)).toEqual([]);
    });

    it('no deja el archivo temporal si lo interrumpen con una señal', async () => {
        const salida = await createOutputFolder(CONTENEDOR_POSTGRES, rutas, 'senal');
        const lento = await createFakeProgram(
            CONTENEDOR_POSTGRES,
            `${rutas.carpeta}/falso-pg-dump-lento`,
            'pg_dump',
            'printf "PGDMP"; sleep 30',
        );

        // Se lanza en segundo plano, se espera a que exista el temporal y se le envía SIGTERM
        const resultado = await execInContainer(
            CONTENEDOR_POSTGRES,
            [
                'bash',
                '-c',
                `export PATH="${lento}:${rutas.bin}:$PATH"; bash ${rutas.scripts}/${SCRIPT_RESPALDAR} >/dev/null 2>&1 &
                 pid=$!
                 for _ in $(seq 1 50); do ls ${salida}/*.tmp >/dev/null 2>&1 && break; sleep 0.1; done
                 ls ${salida}/*.tmp >/dev/null 2>&1 || { echo "nunca hubo temporal"; exit 9; }
                 kill -TERM $pid
                 wait $pid; echo "codigo=$?"
                 ls -A ${salida}`,
            ],
            {
                env: { DATABASE_URL: urlContenedor, RESPALDOS_DIR: salida, RESPALDOS_DESTINATARIO: principal.recipient },
                check: false,
            },
        );

        expect(resultado.stdout).toContain('codigo=143');
        expect(resultado.stdout.replace('codigo=143', '').trim()).toBe('');
    });
});
