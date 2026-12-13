import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { generateAgeKeyPair, type AgeKeyPair } from '../../test-utils/age.js';
import {
    copyFromContainer,
    copyToContainer,
    execInContainer,
    startTemporaryMongo,
    stopTemporaryMongo,
    type TemporaryMongo,
} from '../../test-utils/docker.js';
import { dropTestDatabase, openTestDatabase } from '../../test-utils/mongo.js';
import { buildOrderData } from '../../test-utils/orden-servicio.js';
import {
    createFakeProgram,
    createOutputFolder,
    hashContainerFile,
    listContainerFolder,
    prepareRespaldosContainer,
    runRespaldoScript,
    type RespaldosContainerPaths,
} from '../../test-utils/respaldos.js';
import { OrdenServicio } from '../../modules/ordenes-servicio/orden-servicio.model.js';

// Levantar MongoDB, preparar age y cada script hacen varias llamadas a docker
vi.setConfig({ testTimeout: 120_000, hookTimeout: 240_000 });

const SCRIPT_RESPALDAR = 'respaldar-mongo.sh';
const NOMBRE_CON_TILDES = 'Ñandú Peña Núñez';
const CONTRASENA_SECRETA = 'secreto-que-no-debe-salir-99';
const PATRON_ARCHIVO = /^mongo-\d{8}T\d{6}Z\.archive\.gz\.age$/;
const URI_CONTENEDOR = 'mongodb://localhost:27017/?replicaSet=rs0';

let origen: TemporaryMongo;
let rutas: RespaldosContainerPaths;
let principal: AgeKeyPair;
let otra: AgeKeyPair;
let carpetaLocal: string;

/**
 * Ejecuta la copia de MongoDB con las variables válidas, cambiando solo lo que se indique.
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
        MONGODB_URI: URI_CONTENEDOR,
        RESPALDOS_DIR: salida,
        RESPALDOS_DESTINATARIO: principal.recipient,
    };
    for (const [nombre, valor] of Object.entries(cambios)) {
        if (valor === undefined) delete env[nombre];
        else env[nombre] = valor;
    }
    return runRespaldoScript(origen.contenedor, rutas, SCRIPT_RESPALDAR, env, opciones);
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

/**
 * Resume las órdenes de la base de origen para comprobar que la copia no las modificó.
 *
 * @returns Los documentos, como texto, ordenados por número de orden.
 */
async function summarizeSource(): Promise<string> {
    return JSON.stringify(await OrdenServicio.find().sort({ numeroOrden: 1 }).lean());
}

beforeAll(async () => {
    origen = await startTemporaryMongo();
    rutas = await prepareRespaldosContainer(origen.contenedor);
    principal = await generateAgeKeyPair(origen.contenedor, 'principal', { carpeta: rutas.carpeta });
    otra = await generateAgeKeyPair(origen.contenedor, 'otra', { carpeta: rutas.carpeta });
    carpetaLocal = await mkdtemp(join(tmpdir(), 'respaldos-mongo-'));

    // Se siembra con el modelo real, para que existan sus índices (entre ellos el único parcial)
    process.env.MONGODB_URI = `mongodb://127.0.0.1:${origen.puerto}/?directConnection=true`;
    await openTestDatabase();
    await OrdenServicio.create(
        buildOrderData({
            numeroOrden: 'OS-2026-0001',
            cliente: { id: 1, nombre: NOMBRE_CON_TILDES, nombreBusqueda: 'nandu pena nunez', identificacion: '1234567', telefonoPrincipal: '3001234567' },
        }),
    );
    await OrdenServicio.create(buildOrderData({ numeroOrden: 'OS-2026-0002', vehiculo: { id: 11, placa: 'XYZ98K', marca: { id: 2, nombre: 'Bajaj' }, linea: 'Pulsar', modelo: 2023, cilindraje: 200 } }));
});

afterAll(async () => {
    await dropTestDatabase().catch(() => undefined);
    if (origen) await stopTemporaryMongo(origen);
    if (carpetaLocal) await rm(carpetaLocal, { recursive: true, force: true });
});

describe('respaldar-mongo.sh: copia', () => {
    it('crea una copia cifrada con la fecha UTC en el nombre y no modifica los datos de origen', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'normal');
        const antes = await summarizeSource();
        const inicio = Date.now();

        const resultado = await runBackup(salida);

        expect(resultado.code).toBe(0);
        const archivo = parseBackupPath(resultado.stdout);
        const nombres = await listContainerFolder(origen.contenedor, salida);
        expect(nombres).toHaveLength(1);
        expect(nombres[0]).toMatch(PATRON_ARCHIVO);
        expect(archivo).toBe(`${salida}/${nombres[0]}`);

        const [, fecha] = /^mongo-(\d{8}T\d{6}Z)\./.exec(nombres[0] as string) ?? [];
        const iso = `${fecha?.slice(0, 4)}-${fecha?.slice(4, 6)}-${fecha?.slice(6, 8)}T${fecha?.slice(9, 11)}:${fecha?.slice(11, 13)}:${fecha?.slice(13, 15)}Z`;
        expect(Math.abs(new Date(iso).getTime() - inicio)).toBeLessThan(2 * 60_000);

        const modo = await execInContainer(origen.contenedor, ['stat', '-c', '%a', archivo]);
        expect(modo.stdout.trim()).toBe('600');
        expect(await summarizeSource()).toBe(antes);
    });

    it('toma la copia del servidor completo aunque la URI traiga una base de datos, como la de la API', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'uri-con-base');

        const resultado = await runBackup(salida, { MONGODB_URI: 'mongodb://localhost:27017/edwar_motos?replicaSet=rs0' });

        expect(resultado.code).toBe(0);
        expect(resultado.stderr).not.toContain('oplog');
        expect(await listContainerFolder(origen.contenedor, salida)).toHaveLength(1);
    });

    it('queda cifrada: tiene la cabecera de age y no deja ver gzip ni los datos', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'cifrada');
        const archivo = parseBackupPath((await runBackup(salida)).stdout);
        const local = join(carpetaLocal, 'cifrada.archive.gz.age');
        await copyFromContainer(origen.contenedor, archivo, local);

        const bytes = await readFile(local);

        expect(bytes.subarray(0, 21).toString('latin1')).toBe('age-encryption.org/v1');
        expect(bytes.includes(Buffer.from([0x1f, 0x8b, 0x08]))).toBe(false);
        expect(bytes.includes(Buffer.from('Ñandú'))).toBe(false);
        expect(bytes.includes(Buffer.from('OS-2026'))).toBe(false);
        expect(bytes.includes(Buffer.from('ordenes'))).toBe(false);
    });

    it('solo la clave privada correspondiente la abre, y adentro hay un archivo gzip', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'abre');
        const archivo = parseBackupPath((await runBackup(salida)).stdout);
        const abrir = (identidad: string) =>
            execInContainer(
                origen.contenedor,
                ['bash', '-c', `set -o pipefail; ${rutas.bin}/age -d -i ${identidad} ${archivo} | gzip -t`],
                { check: false },
            );

        expect((await abrir(principal.identityPath)).code).toBe(0);
        expect((await abrir(otra.identityPath)).code).not.toBe(0);
    });

    it('acepta una clave pública X25519 clásica además de la híbrida', async () => {
        const clasica = await generateAgeKeyPair(origen.contenedor, 'clasica', { clasica: true, carpeta: rutas.carpeta });
        const salida = await createOutputFolder(origen.contenedor, rutas, 'clasica');

        const resultado = await runBackup(salida, { RESPALDOS_DESTINATARIO: clasica.recipient });

        expect(resultado.code).toBe(0);
        const abrir = await execInContainer(
            origen.contenedor,
            ['bash', '-c', `set -o pipefail; ${rutas.bin}/age -d -i ${clasica.identityPath} ${parseBackupPath(resultado.stdout)} | gzip -t`],
            { check: false },
        );
        expect(abrir.code).toBe(0);
    });

    it('dos copias con segundos de diferencia quedan en archivos distintos y la primera no se toca', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'dos');
        const primera = parseBackupPath((await runBackup(salida)).stdout);
        const hashPrimera = await hashContainerFile(origen.contenedor, primera);
        await execInContainer(origen.contenedor, ['sleep', '1.1']);

        const segunda = await runBackup(salida);

        expect(segunda.code).toBe(0);
        const nombres = await listContainerFolder(origen.contenedor, salida);
        expect(nombres).toHaveLength(2);
        expect(nombres.every((nombre) => PATRON_ARCHIVO.test(nombre))).toBe(true);
        expect(await hashContainerFile(origen.contenedor, primera)).toBe(hashPrimera);
    });

    it('no sobrescribe una copia que ya tiene ese nombre', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'mismo-nombre');
        const reloj = await createFakeProgram(origen.contenedor, `${rutas.carpeta}/falso-reloj`, 'date', 'echo 20260101T000000Z');
        const archivo = parseBackupPath((await runBackup(salida, {}, { pathExtra: [reloj] })).stdout);
        const hashAntes = await hashContainerFile(origen.contenedor, archivo);

        const segunda = await runBackup(salida, {}, { pathExtra: [reloj] });

        expect(segunda.code).not.toBe(0);
        expect(segunda.stderr).toContain('ya existe');
        expect(await listContainerFolder(origen.contenedor, salida)).toEqual(['mongo-20260101T000000Z.archive.gz.age']);
        expect(await hashContainerFile(origen.contenedor, archivo)).toBe(hashAntes);
    });

    it('refleja un único instante aunque se escriba mientras corre la copia', async () => {
        const destino = await startTemporaryMongo();
        try {
            // Un escritor inserta primero en «a» y luego en «b», una y otra vez: en cualquier instante
            // coherente hay tantos documentos en «b» como en «a», o uno menos
            const escritor = `
                const base = db.getSiblingDB('consistencia');
                for (let i = 0; i < 200000; i++) { base.a.insertOne({ i }); base.b.insertOne({ i }); }`;
            await execInContainer(origen.contenedor, ['bash', '-c', `nohup mongosh --quiet --eval "${escritor.replace(/\n/g, ' ')}" >/tmp/escritor.log 2>&1 &`]);
            await execInContainer(origen.contenedor, [
                'bash',
                '-c',
                `for _ in $(seq 1 100); do [ "$(mongosh --quiet --eval "db.getSiblingDB('consistencia').b.countDocuments()")" -gt 200 ] && exit 0; sleep 0.2; done; exit 1`,
            ]);

            const salida = await createOutputFolder(origen.contenedor, rutas, 'escrituras');
            const resultado = await runBackup(salida);
            await execInContainer(origen.contenedor, ['pkill', '-f', 'mongosh'], { check: false });
            expect(resultado.code).toBe(0);

            // Se restaura en un servidor aparte y se cuenta lo que quedó
            const archivo = parseBackupPath(resultado.stdout);
            const local = join(carpetaLocal, 'escrituras.age');
            await copyFromContainer(origen.contenedor, archivo, local);
            const rutasDestino = await prepareRespaldosContainer(destino.contenedor);
            await copyToContainer(local, destino.contenedor, `${rutasDestino.carpeta}/escrituras.age`);
            const identidad = await execInContainer(origen.contenedor, ['cat', principal.identityPath]);
            await execInContainer(destino.contenedor, ['bash', '-c', `cat > ${rutasDestino.carpeta}/identidad.txt`], { input: identidad.stdout });
            const restaurar = await execInContainer(
                destino.contenedor,
                [
                    'bash',
                    '-c',
                    `set -o pipefail; ${rutasDestino.bin}/age -d -i ${rutasDestino.carpeta}/identidad.txt ${rutasDestino.carpeta}/escrituras.age | mongorestore --archive --gzip --oplogReplay`,
                ],
                { check: false },
            );
            expect(restaurar.code, restaurar.stderr).toBe(0);
            const conteo = await execInContainer(destino.contenedor, [
                'mongosh',
                '--quiet',
                '--eval',
                "const b = db.getSiblingDB('consistencia'); JSON.stringify({ a: b.a.countDocuments(), b: b.b.countDocuments() })",
            ]);
            const { a, b } = JSON.parse(conteo.stdout.trim()) as { a: number; b: number };

            expect(a).toBeGreaterThan(200); // la copia vio escrituras que ya estaban en curso
            expect(a).toBeLessThan(200_000); // y se tomó mientras el escritor seguía
            expect([b, b + 1]).toContain(a);
        } finally {
            await stopTemporaryMongo(destino);
        }
    });
});

describe('respaldar-mongo.sh: errores', () => {
    it('falla sin dejar archivos si el servidor no responde, y no imprime la contraseña', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'inalcanzable');

        const resultado = await runBackup(salida, {
            MONGODB_URI: `mongodb://usuario:${CONTRASENA_SECRETA}@localhost:1/?replicaSet=rs0`,
        });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('no se pudo conectar a MongoDB');
        expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(CONTRASENA_SECRETA);
        expect(await listContainerFolder(origen.contenedor, salida)).toEqual([]);
    });

    it('rechaza una URI que no es de MongoDB sin imprimirla', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'uri-invalida');

        const resultado = await runBackup(salida, { MONGODB_URI: `http://usuario:${CONTRASENA_SECRETA}@localhost/` });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('MONGODB_URI no es una URI de MongoDB');
        expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(CONTRASENA_SECRETA);
        expect(await listContainerFolder(origen.contenedor, salida)).toEqual([]);
    });

    it('se niega si la carpeta de destino no existe', async () => {
        const resultado = await runBackup(`${rutas.carpeta}/no-existe`);

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('RESPALDOS_DIR no existe o no se puede escribir');
    });

    it('se niega si la carpeta de destino es un archivo', async () => {
        const archivo = `${rutas.carpeta}/es-un-archivo`;
        await execInContainer(origen.contenedor, ['touch', archivo]);

        const resultado = await runBackup(archivo);

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('RESPALDOS_DIR');
    });

    it('se niega si el usuario no puede escribir en la carpeta de destino', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'solo-lectura');
        await execInContainer(origen.contenedor, ['chmod', '555', salida]);

        const resultado = await runBackup(salida, {}, { user: 'mongodb' });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('RESPALDOS_DIR no existe o no se puede escribir');
        expect(await listContainerFolder(origen.contenedor, salida)).toEqual([]);
    });

    it.each(['MONGODB_URI', 'RESPALDOS_DIR', 'RESPALDOS_DESTINATARIO'])(
        'se niega, nombrando la variable, si falta %s',
        async (variable) => {
            const salida = await createOutputFolder(origen.contenedor, rutas, `sin-${variable}`);

            const resultado = await runBackup(salida, { [variable]: undefined });

            expect(resultado.code).not.toBe(0);
            expect(resultado.stderr).toContain(`falta la variable ${variable}`);
            expect(await listContainerFolder(origen.contenedor, salida)).toEqual([]);
        },
    );

    it('trata una variable vacía como faltante y nombra todas las que faltan', async () => {
        const resultado = await runBackup(`${rutas.carpeta}/x`, { MONGODB_URI: '', RESPALDOS_DESTINATARIO: '' });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('falta la variable MONGODB_URI RESPALDOS_DESTINATARIO');
    });

    describe('destinatario inválido', () => {
        const casos: [string, () => Promise<string>][] = [
            ['un texto cualquiera', async () => 'esto-no-es-una-clave'],
            [
                'una clave privada',
                async () => {
                    const { stdout } = await execInContainer(origen.contenedor, ['cat', principal.identityPath]);
                    return /^AGE-SECRET-KEY-.+$/m.exec(stdout)?.[0] ?? '';
                },
            ],
            ['una clave pública truncada', async () => principal.recipient.slice(0, 40)],
        ];

        it.each(casos)('falla antes de conectarse, sin dejar archivos y sin imprimir el valor: %s', async (_nombre, obtener) => {
            const valor = await obtener();
            expect(valor).not.toBe('');
            const salida = await createOutputFolder(origen.contenedor, rutas, 'destinatario-invalido');

            // El servidor está caído a propósito: si el script intentara conectarse, el error sería otro
            const resultado = await runBackup(salida, {
                RESPALDOS_DESTINATARIO: valor,
                MONGODB_URI: 'mongodb://localhost:1/?replicaSet=rs0',
            });

            expect(resultado.code).not.toBe(0);
            expect(resultado.stderr).toContain('RESPALDOS_DESTINATARIO no es una clave pública de age válida');
            expect(resultado.stderr).not.toContain('conectar');
            expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(valor);
            expect(await listContainerFolder(origen.contenedor, salida)).toEqual([]);
        });
    });
});

describe('respaldar-mongo.sh: fallos durante la copia', () => {
    it('no deja restos si mongodump falla a mitad, y no toca las copias anteriores', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'mongodump-falla');
        const anterior = parseBackupPath((await runBackup(salida)).stdout);
        const hashAnterior = await hashContainerFile(origen.contenedor, anterior);
        const nombreAnterior = (await listContainerFolder(origen.contenedor, salida))[0];
        await execInContainer(origen.contenedor, ['sleep', '1.1']);
        const falso = await createFakeProgram(
            origen.contenedor,
            `${rutas.carpeta}/falso-mongodump`,
            'mongodump',
            "printf 'parcial'; echo 'mongodump: error de mentira' >&2; exit 1",
        );

        const resultado = await runBackup(salida, {}, { pathExtra: [falso] });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('la copia falló');
        expect(resultado.stderr).toContain('error de mentira');
        expect(await listContainerFolder(origen.contenedor, salida)).toEqual([nombreAnterior]);
        expect(await hashContainerFile(origen.contenedor, anterior)).toBe(hashAnterior);
    });

    it('no deja el archivo si el cifrado produce algo sin la cabecera de age', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'sin-cabecera');
        const falso = await createFakeProgram(
            origen.contenedor,
            `${rutas.carpeta}/falso-age`,
            'age',
            'salida=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && salida="$2"; shift; done; cat >/dev/null; [ -z "$salida" ] || printf "contenido-sin-cabecera" > "$salida"',
        );

        const resultado = await runBackup(salida, {}, { pathExtra: [falso] });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain('vacío o sin la cabecera de age');
        expect(await listContainerFolder(origen.contenedor, salida)).toEqual([]);
    });

    it('no deja el archivo si el cifrado produce un archivo vacío', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'vacio');
        const falso = await createFakeProgram(
            origen.contenedor,
            `${rutas.carpeta}/falso-age-vacio`,
            'age',
            'salida=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && salida="$2"; shift; done; cat >/dev/null; [ -z "$salida" ] || : > "$salida"',
        );

        const resultado = await runBackup(salida, {}, { pathExtra: [falso] });

        expect(resultado.code).not.toBe(0);
        expect(await listContainerFolder(origen.contenedor, salida)).toEqual([]);
    });

    it('no deja el archivo temporal si lo interrumpen con una señal', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'senal');
        const lento = await createFakeProgram(origen.contenedor, `${rutas.carpeta}/falso-mongodump-lento`, 'mongodump', 'printf "parcial"; sleep 30');

        const resultado = await execInContainer(
            origen.contenedor,
            [
                'bash',
                '-c',
                `export PATH="${lento}:${rutas.bin}:$PATH"; bash ${rutas.scripts}/${SCRIPT_RESPALDAR} >/dev/null 2>&1 &
                 pid=$!
                 for _ in $(seq 1 100); do ls ${salida}/*.tmp >/dev/null 2>&1 && break; sleep 0.1; done
                 ls ${salida}/*.tmp >/dev/null 2>&1 || { echo "nunca hubo temporal"; exit 9; }
                 kill -TERM $pid
                 wait $pid; echo "codigo=$?"
                 ls -A ${salida}`,
            ],
            {
                env: { MONGODB_URI: URI_CONTENEDOR, RESPALDOS_DIR: salida, RESPALDOS_DESTINATARIO: principal.recipient },
                check: false,
            },
        );

        expect(resultado.stdout).toContain('codigo=143');
        expect(resultado.stdout.replace('codigo=143', '').trim()).toBe('');
    });
});

describe('respaldar-mongo.sh: URI y archivo temporal', () => {
    it('fija sus tiempos límite y descarta los que traiga la URI, sin perder el resto de parámetros', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'uri-tiempos');
        const registro = `${rutas.carpeta}/uri-mongosh.txt`;
        const falso = await createFakeProgram(
            origen.contenedor,
            `${rutas.carpeta}/falso-mongosh`,
            'mongosh',
            `printf '%s\n' "$1" > ${registro}; echo 'falso: sin conexion' >&2; exit 1`,
        );

        const resultado = await runBackup(
            salida,
            { MONGODB_URI: 'mongodb://localhost:27017/edwar_motos?replicaSet=rs0&connectTimeoutMS=5&serverSelectionTimeoutMS=7&readPreference=primary' },
            { pathExtra: [falso] },
        );

        expect(resultado.code).not.toBe(0);
        const uri = (await execInContainer(origen.contenedor, ['cat', registro])).stdout.trim();
        expect(uri).toBe('mongodb://localhost:27017/?replicaSet=rs0&readPreference=primary&connectTimeoutMS=10000&serverSelectionTimeoutMS=10000');
    });

    it('acepta una carpeta de destino relativa que empieza por un guion', async () => {
        const trabajo = await createOutputFolder(origen.contenedor, rutas, 'relativa');
        await execInContainer(origen.contenedor, ['mkdir', '--', `${trabajo}/-guion`]);

        const resultado = await runBackup('-guion', {}, { carpetaTrabajo: trabajo });

        expect(resultado.code).toBe(0);
        expect(await listContainerFolder(origen.contenedor, `${trabajo}/-guion`)).toHaveLength(1);
    });

    it('dos copias simultáneas con el mismo nombre dejan una sola copia, íntegra y sin temporales', async () => {
        const salida = await createOutputFolder(origen.contenedor, rutas, 'simultaneas');
        const reloj = await createFakeProgram(origen.contenedor, `${rutas.carpeta}/falso-reloj-simultaneas`, 'date', 'echo 20260101T000000Z');

        const [a, b] = await Promise.all([
            runBackup(salida, {}, { pathExtra: [reloj] }),
            runBackup(salida, {}, { pathExtra: [reloj] }),
        ]);

        expect([a.code, b.code].filter((codigo) => codigo === 0)).toHaveLength(1);
        const fallida = a.code === 0 ? b : a;
        expect(fallida.code).not.toBe(0);
        expect(fallida.stderr).toContain('ya existe');
        expect(await listContainerFolder(origen.contenedor, salida)).toEqual(['mongo-20260101T000000Z.archive.gz.age']);
        const cabecera = await execInContainer(origen.contenedor, ['head', '-c', '21', `${salida}/mongo-20260101T000000Z.archive.gz.age`]);
        expect(cabecera.stdout).toBe('age-encryption.org/v1');
    });
});
