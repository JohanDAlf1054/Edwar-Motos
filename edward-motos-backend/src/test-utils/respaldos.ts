import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARPETA_RESPALDOS_CONTENEDOR, installAgeInContainer } from './age.js';
import { copyToContainer, execInContainer, type DockerResult } from './docker.js';

/** Carpeta del repositorio con los scripts de copia y restauración (`infra/respaldos/`). */
export const CARPETA_SCRIPTS_RESPALDOS = fileURLToPath(new URL('../../../infra/respaldos/', import.meta.url));

/** Dónde quedó todo dentro del contenedor tras `prepareRespaldosContainer`. */
export interface RespaldosContainerPaths {
    /** Carpeta base de las pruebas dentro del contenedor. */
    carpeta: string;
    /** Carpeta de `age` y `age-keygen`. */
    bin: string;
    /** Carpeta con los scripts `.sh`. */
    scripts: string;
}

/**
 * Deja listo un contenedor para ejecutar los scripts de `infra/respaldos/`: instala age y copia
 * los scripts, tal como estén en el repositorio.
 *
 * @param contenedor - Contenedor en marcha (el de PostgreSQL o el de MongoDB).
 * @param carpeta - Carpeta base dentro del contenedor; por defecto `/tmp/respaldos`.
 * @returns Las rutas de los binarios y de los scripts dentro del contenedor.
 * @throws Si no se puede obtener age, no se pueden leer los scripts o `docker` falla.
 */
export async function prepareRespaldosContainer(
    contenedor: string,
    carpeta: string = CARPETA_RESPALDOS_CONTENEDOR,
): Promise<RespaldosContainerPaths> {
    const bin = await installAgeInContainer(contenedor, { carpeta });
    const scripts = `${carpeta}/scripts`;
    await execInContainer(contenedor, ['mkdir', '-p', scripts]);

    const archivos = (await readdir(CARPETA_SCRIPTS_RESPALDOS)).filter((nombre) => nombre.endsWith('.sh'));
    for (const archivo of archivos) {
        await copyToContainer(join(CARPETA_SCRIPTS_RESPALDOS, archivo), contenedor, `${scripts}/${archivo}`);
    }
    return { carpeta, bin, scripts };
}

/** Opciones de `runRespaldoScript`. */
export interface RunRespaldoScriptOptions {
    /** Usuario con el que se ejecuta; por defecto root. */
    user?: string;
    /** Carpetas que se anteponen al `PATH` (para sustituir una herramienta por una de mentira). */
    pathExtra?: string[];
    /** Argumentos posicionales del script (por ejemplo, la ruta de la copia que se restaura). */
    argumentos?: string[];
    /** Segundos antes de cortar el script. Por defecto 120. */
    timeoutSegundos?: number;
    /** Carpeta donde se ejecuta, para probar rutas relativas. Por defecto, la del contenedor. */
    carpetaTrabajo?: string;
}

/**
 * Ejecuta un script de `infra/respaldos/` dentro de un contenedor, con age en el `PATH`.
 *
 * @param contenedor - Contenedor donde se prepararon los scripts.
 * @param rutas - Lo que devolvió `prepareRespaldosContainer`.
 * @param script - Nombre del script (por ejemplo `respaldar-postgres.sh`).
 * @param env - Variables de entorno del script. Solo estas (más las del contenedor).
 * @param opciones - Usuario, carpetas extra del `PATH`, argumentos y tiempo límite.
 * @returns El código de salida y la salida del script; nunca lanza por un código distinto de 0.
 * @throws Si `docker` no se puede ejecutar o el script supera el tiempo límite.
 */
export async function runRespaldoScript(
    contenedor: string,
    rutas: RespaldosContainerPaths,
    script: string,
    env: Record<string, string>,
    opciones: RunRespaldoScriptOptions = {},
): Promise<DockerResult> {
    const { user, pathExtra = [], argumentos = [], timeoutSegundos = 120, carpetaTrabajo = '.' } = opciones;
    const prefijo = [...pathExtra, rutas.bin].join(':');
    const comando = ['bash', '-c', 'cd -- "$CARPETA_TRABAJO" && export PATH="$PATH_PREFIJO:$PATH"; exec bash "$RUTA_SCRIPT" "$@"', 'bash', ...argumentos];
    return execInContainer(contenedor, comando, {
        env: { ...env, PATH_PREFIJO: prefijo, RUTA_SCRIPT: `${rutas.scripts}/${script}`, CARPETA_TRABAJO: carpetaTrabajo },
        user,
        check: false,
        timeoutMs: timeoutSegundos * 1000,
    });
}

/**
 * Crea una carpeta de salida única dentro del contenedor.
 *
 * @param contenedor - Contenedor en marcha.
 * @param rutas - Lo que devolvió `prepareRespaldosContainer`.
 * @param nombre - Nombre de la carpeta, único dentro de la prueba.
 * @returns La ruta de la carpeta dentro del contenedor.
 * @throws Si `docker` falla.
 */
export async function createOutputFolder(
    contenedor: string,
    rutas: RespaldosContainerPaths,
    nombre: string,
): Promise<string> {
    const carpeta = `${rutas.carpeta}/salida-${nombre}`;
    await execInContainer(contenedor, ['rm', '-rf', carpeta]);
    await execInContainer(contenedor, ['mkdir', '-p', carpeta]);
    return carpeta;
}

/**
 * Lista los nombres que hay en una carpeta del contenedor, incluidos los ocultos.
 *
 * @param contenedor - Contenedor en marcha.
 * @param carpeta - Ruta dentro del contenedor.
 * @returns Los nombres, ordenados; vacía si la carpeta está vacía.
 * @throws Si la carpeta no existe o `docker` falla.
 */
export async function listContainerFolder(contenedor: string, carpeta: string): Promise<string[]> {
    const { stdout } = await execInContainer(contenedor, ['ls', '-A', carpeta]);
    return stdout.split('\n').filter(Boolean).sort();
}

/**
 * Calcula el SHA-256 de un archivo del contenedor.
 *
 * @param contenedor - Contenedor en marcha.
 * @param archivo - Ruta dentro del contenedor.
 * @returns El hash en hexadecimal.
 * @throws Si el archivo no existe o `docker` falla.
 */
export async function hashContainerFile(contenedor: string, archivo: string): Promise<string> {
    const { stdout } = await execInContainer(contenedor, ['sha256sum', archivo]);
    return stdout.split(' ')[0] ?? '';
}

/**
 * Crea en el contenedor un programa de mentira que sustituye al real cuando su carpeta va primero
 * en el `PATH`.
 *
 * @param contenedor - Contenedor en marcha.
 * @param carpeta - Carpeta donde se crea (se crea si no existe).
 * @param nombre - Nombre del programa (`pg_dump`, `age`, `date`...).
 * @param contenido - Texto del script de `bash` (sin la primera línea).
 * @returns La carpeta, para pasarla en `pathExtra`.
 * @throws Si `docker` falla.
 */
export async function createFakeProgram(
    contenedor: string,
    carpeta: string,
    nombre: string,
    contenido: string,
): Promise<string> {
    await execInContainer(contenedor, ['mkdir', '-p', carpeta]);
    await execInContainer(
        contenedor,
        ['bash', '-c', `cat > "${carpeta}/${nombre}" && chmod 755 "${carpeta}/${nombre}"`],
        { input: `#!/usr/bin/env bash\n${contenido}\n` },
    );
    return carpeta;
}
