import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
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
    prepareRespaldosContainer,
    runRespaldoScript,
    type RespaldosContainerPaths,
} from '../../test-utils/respaldos.js';
import { OrdenServicio } from '../../modules/ordenes-servicio/orden-servicio.model.js';

// Levantar tres MongoDB, preparar age y cada script hacen muchas llamadas a docker
vi.setConfig({ testTimeout: 120_000, hookTimeout: 360_000 });

const NOMBRE_CON_TILDES = 'Ñandú Peña Núñez';
const CONTRASENA_SECRETA = 'secreto-que-no-debe-salir-55';
const URI_CONTENEDOR = 'mongodb://localhost:27017/?replicaSet=rs0';
const SCRIPT_RESPALDAR = 'respaldar-mongo.sh';
const SCRIPT_RESTAURAR = 'restaurar-mongo.sh';
// Nombre real de la colección de órdenes, el que le da el modelo
const COLECCION_ORDENES = OrdenServicio.collection.name;

/** Un servidor temporal con age y los scripts, y las claves que se le copiaron. */
interface Servidor {
    mongo: TemporaryMongo;
    rutas: RespaldosContainerPaths;
    principal: string; // ruta de la clave privada correcta, dentro del contenedor
    otra: string; // ruta de una clave privada que no corresponde a la copia
}

let origen: Servidor;
let destinoVacio: Servidor; // solo recibe restauraciones que deben fallar: nunca se escribe en él
let destinoRestaurado: Servidor; // recibe la restauración que debe salir bien
let claves: { principal: AgeKeyPair; otra: AgeKeyPair };
let nombreBase: string; // base temporal que sembró la prueba en el origen
let copiaEnOrigen: string;
let carpetaLocal: string;

/**
 * Copia un archivo de un contenedor a otro, pasando por una carpeta temporal del equipo.
 *
 * @param desde - Contenedor de origen.
 * @param rutaDesde - Ruta del archivo en el contenedor de origen.
 * @param hacia - Contenedor de destino.
 * @param rutaHacia - Ruta del archivo en el contenedor de destino.
 * @returns Una promesa que se resuelve al terminar.
 * @throws Si el archivo no existe o `docker` falla.
 */
async function moveFile(desde: string, rutaDesde: string, hacia: string, rutaHacia: string): Promise<void> {
    const local = join(carpetaLocal, `${Math.random().toString(16).slice(2)}.bin`);
    await copyFromContainer(desde, rutaDesde, local);
    await copyToContainer(local, hacia, rutaHacia);
}

/**
 * Prepara un servidor temporal: age, los scripts y las dos claves privadas de la prueba.
 *
 * @returns El servidor listo.
 */
async function createServer(): Promise<Servidor> {
    const mongo = await startTemporaryMongo();
    const rutas = await prepareRespaldosContainer(mongo.contenedor);
    return { mongo, rutas, principal: `${rutas.carpeta}/claves/principal.txt`, otra: `${rutas.carpeta}/claves/otra.txt` };
}

/**
 * Copia las claves privadas de las pruebas a un servidor, para que pueda restaurar.
 *
 * @param servidor - Servidor que recibe las claves.
 * @returns Una promesa que se resuelve al terminar.
 */
async function installKeys(servidor: Servidor): Promise<void> {
    await execInContainer(servidor.mongo.contenedor, ['mkdir', '-p', `${servidor.rutas.carpeta}/claves`]);
    await moveFile(origen.mongo.contenedor, origen.principal, servidor.mongo.contenedor, servidor.principal);
    await moveFile(origen.mongo.contenedor, origen.otra, servidor.mongo.contenedor, servidor.otra);
}

/**
 * Evalúa una expresión de `mongosh` en un servidor y devuelve su salida.
 *
 * @param servidor - Servidor donde se evalúa.
 * @param expresion - Código de JavaScript de `mongosh`; su último valor se imprime.
 * @returns La salida estándar, sin espacios en los extremos.
 * @throws Si `mongosh` falla.
 */
async function evaluate(servidor: Servidor, expresion: string): Promise<string> {
    const { stdout } = await execInContainer(servidor.mongo.contenedor, ['mongosh', '--quiet', '--eval', expresion]);
    return stdout.trim();
}

/**
 * Lista los nombres de las bases de datos de usuario de un servidor.
 *
 * @param servidor - Servidor que se consulta.
 * @returns Los nombres, ordenados, sin `admin`, `local` ni `config`.
 */
async function listUserDatabases(servidor: Servidor): Promise<string[]> {
    const salida = await evaluate(
        servidor,
        `JSON.stringify(db.adminCommand({ listDatabases: 1, nameOnly: true }).databases.map((b) => b.name).filter((n) => !['admin', 'local', 'config'].includes(n)).sort())`,
    );
    return JSON.parse(salida) as string[];
}

/**
 * Ejecuta la restauración de MongoDB en un servidor.
 *
 * @param servidor - Servidor de destino, con age y los scripts.
 * @param archivo - Ruta de la copia dentro de ese contenedor; `null` no pasa ningún argumento.
 * @param cambios - Variables que reemplazan a las válidas; `undefined` la quita.
 * @returns El resultado del script.
 */
async function runRestore(
    servidor: Servidor,
    archivo: string | null,
    cambios: Record<string, string | undefined> = {},
) {
    const env: Record<string, string> = { RESTAURAR_MONGODB_URI: URI_CONTENEDOR, RESTAURAR_IDENTIDAD: servidor.principal };
    for (const [nombre, valor] of Object.entries(cambios)) {
        if (valor === undefined) delete env[nombre];
        else env[nombre] = valor;
    }
    return runRespaldoScript(servidor.mongo.contenedor, servidor.rutas, SCRIPT_RESTAURAR, env, {
        argumentos: archivo === null ? [] : [archivo],
    });
}

/**
 * Describe una colección de una base de un servidor: sus índices y todos sus documentos, en JSON
 * extendido (que conserva ids y fechas).
 *
 * @param servidor - Servidor que se consulta.
 * @param coleccion - Nombre de la colección dentro de la base temporal.
 * @returns Un texto que dos servidores con los mismos datos producen igual.
 */
async function describeCollection(servidor: Servidor, coleccion: string): Promise<string> {
    return evaluate(
        servidor,
        `const c = db.getSiblingDB('${nombreBase}').getCollection('${coleccion}');
         EJSON.stringify({ indices: c.getIndexes().sort((a, b) => a.name.localeCompare(b.name)), documentos: c.find().sort({ numeroOrden: 1 }).toArray() })`,
    );
}

beforeAll(async () => {
    carpetaLocal = await mkdtemp(join(tmpdir(), 'respaldos-mongo-restaurar-'));
    origen = await createServer();
    const generadas = await Promise.all([
        generateAgeKeyPair(origen.mongo.contenedor, 'principal', { carpeta: origen.rutas.carpeta }),
        generateAgeKeyPair(origen.mongo.contenedor, 'otra', { carpeta: origen.rutas.carpeta }),
    ]);
    claves = { principal: generadas[0], otra: generadas[1] };

    // Se siembra con el modelo real, para que existan sus índices (entre ellos el único parcial)
    process.env.MONGODB_URI = `mongodb://127.0.0.1:${origen.mongo.puerto}/?directConnection=true`;
    await openTestDatabase();
    nombreBase = mongoose.connection.name;
    await OrdenServicio.create(
        buildOrderData({
            numeroOrden: 'OS-2026-0001',
            cliente: { id: 1, nombre: NOMBRE_CON_TILDES, nombreBusqueda: 'nandu pena nunez', identificacion: '1234567', telefonoPrincipal: '3001234567' },
        }),
    );
    await OrdenServicio.create(
        buildOrderData({
            numeroOrden: 'OS-2026-0002',
            vehiculo: { id: 11, placa: 'XYZ98K', marca: { id: 2, nombre: 'Bajaj' }, linea: 'Pulsar', modelo: 2023, cilindraje: 200 },
        }),
    );

    const salida = await createOutputFolder(origen.mongo.contenedor, origen.rutas, 'origen');
    const copia = await runRespaldoScript(origen.mongo.contenedor, origen.rutas, SCRIPT_RESPALDAR, {
        MONGODB_URI: URI_CONTENEDOR,
        RESPALDOS_DIR: salida,
        RESPALDOS_DESTINATARIO: claves.principal.recipient,
    });
    const anunciada = /^Copia creada: (.+)$/m.exec(copia.stdout)?.[1];
    if (copia.code !== 0 || !anunciada) throw new Error(`No se pudo crear la copia de prueba: ${copia.stderr}`);
    copiaEnOrigen = anunciada;

    [destinoVacio, destinoRestaurado] = await Promise.all([createServer(), createServer()]);
    await Promise.all([installKeys(destinoVacio), installKeys(destinoRestaurado)]);
    await Promise.all(
        [destinoVacio, destinoRestaurado].map((servidor) =>
            moveFile(origen.mongo.contenedor, copiaEnOrigen, servidor.mongo.contenedor, `${servidor.rutas.carpeta}/copia.age`),
        ),
    );
});

afterAll(async () => {
    await dropTestDatabase().catch(() => undefined);
    await Promise.all([origen, destinoVacio, destinoRestaurado].filter(Boolean).map((s) => stopTemporaryMongo(s.mongo)));
    if (carpetaLocal) await rm(carpetaLocal, { recursive: true, force: true });
});

describe('restaurar-mongo.sh: ida y vuelta', () => {
    let resultado: Awaited<ReturnType<typeof runRestore>>;

    beforeAll(async () => {
        resultado = await runRestore(destinoRestaurado, `${destinoRestaurado.rutas.carpeta}/copia.age`);
    });

    it('restaura en un servidor sin datos y termina con código 0', () => {
        expect(resultado.code, resultado.stderr).toBe(0);
        expect(resultado.stdout).toContain('Restauración completa');
    });

    it('conserva las colecciones, los índices y los documentos, con sus ids y fechas', async () => {
        const original = await describeCollection(origen, COLECCION_ORDENES);
        const restaurada = await describeCollection(destinoRestaurado, COLECCION_ORDENES);

        expect(restaurada).toBe(original);
        // No es una comparación vacía: hay dos órdenes, el texto con tildes y los índices del modelo
        const { indices, documentos } = JSON.parse(original) as { indices: { name: string }[]; documentos: unknown[] };
        expect(documentos).toHaveLength(2);
        expect(original).toContain(NOMBRE_CON_TILDES);
        expect(indices.map((indice) => indice.name)).toContain('una_orden_abierta_por_vehiculo');
        expect(await listUserDatabases(destinoRestaurado)).toEqual(await listUserDatabases(origen));
    });

    it('conserva el índice único parcial: sigue rechazando una segunda orden abierta del mismo vehículo', async () => {
        const salida = await evaluate(
            destinoRestaurado,
            `const c = db.getSiblingDB('${nombreBase}').getCollection('${COLECCION_ORDENES}');
             const orden = c.findOne({ numeroOrden: 'OS-2026-0001' });
             delete orden._id; orden.numeroOrden = 'OS-2026-0099';
             try { c.insertOne(orden); 'insertó' } catch (e) { e.code }`,
        );

        expect(salida).toBe('11000');
    });

    it('se niega a restaurar de nuevo sobre el servidor que ya tiene datos, sin modificarlo ni borrarlo', async () => {
        const antes = await describeCollection(destinoRestaurado, COLECCION_ORDENES);

        const segunda = await runRestore(destinoRestaurado, `${destinoRestaurado.rutas.carpeta}/copia.age`);

        expect(segunda.code).not.toBe(0);
        expect(segunda.stderr).toContain('el servidor de destino ya tiene');
        expect(await describeCollection(destinoRestaurado, COLECCION_ORDENES)).toBe(antes);
    });

    it('no modifica los datos de origen', async () => {
        expect(await OrdenServicio.countDocuments()).toBe(2);
    });
});

describe('restaurar-mongo.sh: errores (el destino queda intacto)', () => {
    const copia = () => `${destinoVacio.rutas.carpeta}/copia.age`;

    /**
     * Comprueba que un intento fallido no dejó ninguna base de datos de usuario en el servidor.
     *
     * @param resultado - Resultado del script.
     * @param mensaje - Texto que debe aparecer en el error.
     * @returns Una promesa que se resuelve al terminar las comprobaciones.
     */
    async function expectRejectedWithoutChanges(resultado: Awaited<ReturnType<typeof runRestore>>, mensaje: string) {
        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).toContain(mensaje);
        expect(await listUserDatabases(destinoVacio)).toEqual([]);
    }

    it('con una clave privada equivocada falla y no deja ninguna base en el destino', async () => {
        const resultado = await runRestore(destinoVacio, copia(), { RESTAURAR_IDENTIDAD: destinoVacio.otra });

        await expectRejectedWithoutChanges(resultado, 'no se pudo descifrar la copia');
        for (const ruta of [destinoVacio.principal, destinoVacio.otra]) {
            const { stdout } = await execInContainer(destinoVacio.mongo.contenedor, ['cat', ruta]);
            const secreta = /^AGE-SECRET-KEY-.+$/m.exec(stdout)?.[0] ?? '';
            expect(secreta).not.toBe('');
            expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(secreta);
        }
    });

    it('con un archivo sin cifrar falla y no toca el destino', async () => {
        const sinCifrar = `${origen.rutas.carpeta}/sin-cifrar.gz`;
        await execInContainer(origen.mongo.contenedor, [
            'mongodump', `--uri=${URI_CONTENEDOR}`, `--archive=${sinCifrar}`, '--gzip', '--oplog',
        ]);
        await moveFile(origen.mongo.contenedor, sinCifrar, destinoVacio.mongo.contenedor, `${destinoVacio.rutas.carpeta}/sin-cifrar.gz`);

        const resultado = await runRestore(destinoVacio, `${destinoVacio.rutas.carpeta}/sin-cifrar.gz`);

        await expectRejectedWithoutChanges(resultado, 'no se pudo descifrar la copia');
    });

    it('con un archivo cifrado que no es una copia de MongoDB falla y no toca el destino', async () => {
        const basura = `${destinoVacio.rutas.carpeta}/basura.age`;
        await execInContainer(
            destinoVacio.mongo.contenedor,
            ['bash', '-c', `${destinoVacio.rutas.bin}/age -r ${claves.principal.recipient} -o ${basura}`],
            { input: 'esto no es una copia de mongodump' },
        );

        const resultado = await runRestore(destinoVacio, basura);

        await expectRejectedWithoutChanges(resultado, 'la copia está dañada o no es una copia de MongoDB');
    });

    it('con una copia truncada falla antes de escribir y no deja datos a medias', async () => {
        const truncada = `${destinoVacio.rutas.carpeta}/truncada.age`;
        await execInContainer(destinoVacio.mongo.contenedor, [
            'bash', '-c', `head -c $(( $(stat -c %s "${copia()}") / 2 )) "${copia()}" > "${truncada}"`,
        ]);

        const resultado = await runRestore(destinoVacio, truncada);

        await expectRejectedWithoutChanges(resultado, 'no se pudo descifrar la copia');
    });

    it('con una copia alterada en un byte falla antes de escribir', async () => {
        const alterada = `${destinoVacio.rutas.carpeta}/alterada.age`;
        await execInContainer(destinoVacio.mongo.contenedor, [
            'bash', '-c',
            `cp "${copia()}" "${alterada}"; printf '\\x00' | dd of="${alterada}" bs=1 seek=$(( $(stat -c %s "${alterada}") - 5 )) conv=notrunc 2>/dev/null`,
        ]);

        const resultado = await runRestore(destinoVacio, alterada);

        await expectRejectedWithoutChanges(resultado, 'no se pudo descifrar la copia');
    });

    it('se niega si el archivo de la copia no existe', async () => {
        const resultado = await runRestore(destinoVacio, `${destinoVacio.rutas.carpeta}/no-existe.age`);

        await expectRejectedWithoutChanges(resultado, 'la copia no existe o no se puede leer');
    });

    it('se niega si no se indica la copia', async () => {
        const resultado = await runRestore(destinoVacio, null);

        await expectRejectedWithoutChanges(resultado, 'uso: restaurar-mongo.sh');
    });

    it.each(['RESTAURAR_MONGODB_URI', 'RESTAURAR_IDENTIDAD'])('se niega, nombrando la variable, si falta %s', async (variable) => {
        const resultado = await runRestore(destinoVacio, copia(), { [variable]: undefined });

        await expectRejectedWithoutChanges(resultado, `falta la variable ${variable}`);
    });

    it('falla antes de conectarse si la clave privada no existe o no es un archivo', async () => {
        for (const identidad of [`${destinoVacio.rutas.carpeta}/no-existe.txt`, `${destinoVacio.rutas.carpeta}/claves`]) {
            const resultado = await runRestore(destinoVacio, copia(), {
                RESTAURAR_IDENTIDAD: identidad,
                // El servidor está caído a propósito: si intentara conectarse, el error sería otro
                RESTAURAR_MONGODB_URI: 'mongodb://localhost:1/?replicaSet=rs0',
            });

            expect(resultado.code).not.toBe(0);
            expect(resultado.stderr).toContain('RESTAURAR_IDENTIDAD no apunta a un archivo legible');
            expect(resultado.stderr).not.toContain('conectar');
        }
    });

    it('fija sus tiempos límite y descarta los que traiga la URI, sin perder el resto de parámetros', async () => {
        const registro = `${destinoVacio.rutas.carpeta}/uri-mongosh.txt`;
        const falso = await createFakeProgram(
            destinoVacio.mongo.contenedor,
            `${destinoVacio.rutas.carpeta}/falso-mongosh`,
            'mongosh',
            `printf '%s\n' "$1" > ${registro}; echo 'falso: sin conexion' >&2; exit 1`,
        );

        const resultado = await runRespaldoScript(
            destinoVacio.mongo.contenedor,
            destinoVacio.rutas,
            SCRIPT_RESTAURAR,
            {
                RESTAURAR_MONGODB_URI: 'mongodb://localhost:27017/edwar_motos?replicaSet=rs0&serverSelectionTimeoutMS=7&connectTimeoutMS=5&readPreference=primary',
                RESTAURAR_IDENTIDAD: destinoVacio.principal,
            },
            { argumentos: [copia()], pathExtra: [falso] },
        );

        expect(resultado.code).not.toBe(0);
        const uri = (await execInContainer(destinoVacio.mongo.contenedor, ['cat', registro])).stdout.trim();
        expect(uri).toBe('mongodb://localhost:27017/?replicaSet=rs0&readPreference=primary&connectTimeoutMS=10000&serverSelectionTimeoutMS=10000');
    });

    it('falla sin imprimir la contraseña si el servidor de destino no responde', async () => {
        const resultado = await runRestore(destinoVacio, copia(), {
            RESTAURAR_MONGODB_URI: `mongodb://usuario:${CONTRASENA_SECRETA}@localhost:1/?replicaSet=rs0`,
        });

        await expectRejectedWithoutChanges(resultado, 'no se pudo conectar a MongoDB');
        expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(CONTRASENA_SECRETA);
    });

    it('rechaza una URI que no es de MongoDB sin imprimirla', async () => {
        const resultado = await runRestore(destinoVacio, copia(), {
            RESTAURAR_MONGODB_URI: `http://usuario:${CONTRASENA_SECRETA}@localhost/`,
        });

        await expectRejectedWithoutChanges(resultado, 'RESTAURAR_MONGODB_URI no es una URI de MongoDB');
        expect(`${resultado.stdout}${resultado.stderr}`).not.toContain(CONTRASENA_SECRETA);
    });

    it('se niega si el servidor tiene una sola base ajena y no la toca', async () => {
        const ajeno = await createServer();
        try {
            await installKeys(ajeno);
            await moveFile(origen.mongo.contenedor, copiaEnOrigen, ajeno.mongo.contenedor, `${ajeno.rutas.carpeta}/copia.age`);
            await evaluate(ajeno, `db.getSiblingDB('ajena').cosas.insertOne({ valor: 'mío' })`);

            const resultado = await runRestore(ajeno, `${ajeno.rutas.carpeta}/copia.age`);

            expect(resultado.code).not.toBe(0);
            expect(resultado.stderr).toContain('el servidor de destino ya tiene 1 base(s)');
            expect(await listUserDatabases(ajeno)).toEqual(['ajena']);
            expect(await evaluate(ajeno, `db.getSiblingDB('ajena').cosas.findOne().valor`)).toBe('mío');
        } finally {
            await stopTemporaryMongo(ajeno.mongo);
        }
    });
});

describe('restaurar-mongo.sh: ruta de la copia', () => {
    it('restaura una copia indicada con una ruta relativa que empieza por un guion', async () => {
        const nuevo = await createServer();
        try {
            await installKeys(nuevo);
            await moveFile(origen.mongo.contenedor, copiaEnOrigen, nuevo.mongo.contenedor, `${nuevo.rutas.carpeta}/-copia.age`);

            const resultado = await runRespaldoScript(
                nuevo.mongo.contenedor,
                nuevo.rutas,
                SCRIPT_RESTAURAR,
                { RESTAURAR_MONGODB_URI: URI_CONTENEDOR, RESTAURAR_IDENTIDAD: nuevo.principal },
                { argumentos: ['-copia.age'], carpetaTrabajo: nuevo.rutas.carpeta },
            );

            expect(resultado.code).toBe(0);
            expect(await listUserDatabases(nuevo)).toContain(nombreBase);
        } finally {
            await stopTemporaryMongo(nuevo.mongo);
        }
    });
});
