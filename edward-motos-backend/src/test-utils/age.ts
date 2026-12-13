import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { copyToContainer, execInContainer } from './docker.js';

/** Versión de age que usan las pruebas de los scripts de copia (`infra/respaldos/`). */
export const AGE_VERSION = 'v1.4.0';

/** Arquitecturas de contenedor Linux para las que hay binario. */
export type AgeArchitecture = 'amd64' | 'arm64';

/**
 * SHA-256 de `age-v1.4.0-linux-<arquitectura>.tar.gz`, tomados de las publicaciones oficiales de
 * age (https://github.com/FiloSottile/age/releases/tag/v1.4.0) y comprobados descargando los
 * archivos. Si se cambia `AGE_VERSION`, hay que cambiarlos también.
 */
export const AGE_SHA256: Record<AgeArchitecture, string> = {
    amd64: '63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd',
    arm64: '2d6f8a8c3eb30f365103993601a71fce71e57eeccf6a4c43c42192f899eab436',
};

/** Carpeta de caché de los binarios: dentro de `node_modules`, que git ignora. */
const CACHE_POR_DEFECTO = fileURLToPath(new URL('../../node_modules/.cache/age/', import.meta.url));

/** Carpeta dentro del contenedor donde se copian los scripts, los binarios y las claves de prueba. */
export const CARPETA_RESPALDOS_CONTENEDOR = '/tmp/respaldos';

const PROGRAMAS_DE_AGE = ['age', 'age-keygen'] as const;

/** Implementación de `fetch` que se puede sustituir en las pruebas. */
export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

/** Opciones de `downloadAgeBinaries`. */
export interface DownloadAgeOptions {
    /** Carpeta de caché. Por defecto `node_modules/.cache/age/` de la API. */
    cacheDir?: string;
    /** Descarga de los bytes; por defecto, `fetch`. */
    fetchImpl?: FetchLike;
}

/**
 * Traduce el resultado de `uname -m` a la arquitectura del binario de age.
 *
 * @param maquina - Salida de `uname -m` (por ejemplo `x86_64` o `aarch64`).
 * @returns `amd64` o `arm64`.
 * @throws Si la arquitectura no es una de las dos con binario publicado y comprobado.
 */
export function parseAgeArchitecture(maquina: string): AgeArchitecture {
    switch (maquina.trim()) {
        case 'x86_64':
        case 'amd64':
            return 'amd64';
        case 'aarch64':
        case 'arm64':
            return 'arm64';
        default:
            throw new Error(`Arquitectura «${maquina.trim()}» sin binario de age comprobado (solo amd64 y arm64).`);
    }
}

/**
 * Lee la arquitectura de un contenedor Linux.
 *
 * @param contenedor - Nombre del contenedor en marcha.
 * @returns La arquitectura del binario de age que le corresponde.
 * @throws Si el contenedor no responde o su arquitectura no está soportada.
 */
export async function detectContainerArchitecture(contenedor: string): Promise<AgeArchitecture> {
    const { stdout } = await execInContainer(contenedor, ['uname', '-m']);
    return parseAgeArchitecture(stdout);
}

/**
 * Extrae archivos de un `.tar.gz` sin usar el `tar` del sistema (en Windows, el de Git trata
 * `C:` como una máquina remota). Solo lee archivos normales y no sigue enlaces.
 *
 * @param tarGz - Bytes del archivo `.tar.gz`.
 * @param nombres - Rutas exactas de los archivos que se quieren (por ejemplo `age/age`).
 * @returns Los bytes de cada archivo pedido, por su ruta.
 * @throws Si el archivo está truncado o no contiene alguno de los pedidos.
 */
export function extractTarEntries(tarGz: Buffer, nombres: string[]): Map<string, Buffer> {
    const tar = gunzipSync(tarGz);
    const encontrados = new Map<string, Buffer>();
    let posicion = 0;

    while (posicion + 512 <= tar.length) {
        const cabecera = tar.subarray(posicion, posicion + 512);
        if (cabecera.every((byte) => byte === 0)) break;

        const nombre = cabecera.toString('utf8', 0, 100).replace(/\0.*$/s, '');
        const prefijo = cabecera.toString('utf8', 345, 500).replace(/\0.*$/s, '');
        const tamano = Number.parseInt(cabecera.toString('ascii', 124, 136).replace(/\0.*$/s, '').trim() || '0', 8);
        const tipo = String.fromCharCode(cabecera[156] ?? 0);
        const inicio = posicion + 512;
        if (Number.isNaN(tamano) || inicio + tamano > tar.length) {
            throw new Error('El archivo .tar.gz de age está truncado o dañado.');
        }

        const ruta = prefijo ? `${prefijo}/${nombre}` : nombre;
        if ((tipo === '0' || tipo === '\0') && nombres.includes(ruta)) {
            encontrados.set(ruta, Buffer.from(tar.subarray(inicio, inicio + tamano)));
        }
        posicion = inicio + Math.ceil(tamano / 512) * 512;
    }

    for (const nombre of nombres) {
        if (!encontrados.has(nombre)) throw new Error(`El archivo .tar.gz de age no contiene «${nombre}».`);
    }
    return encontrados;
}

/**
 * Obtiene `age` y `age-keygen` para Linux: los usa de la caché si ya están y, si no, los descarga
 * de las publicaciones oficiales, comprueba el SHA-256 del archivo y los guarda en la caché. Un
 * archivo que no coincide no se usa ni se guarda.
 *
 * @param arquitectura - Arquitectura del contenedor donde se ejecutarán.
 * @param opciones - Carpeta de caché y función de descarga (para pruebas).
 * @returns La carpeta de la caché que contiene los ejecutables `age` y `age-keygen`.
 * @throws Si no hay caché y la descarga falla (sin red), responde con un error HTTP o su SHA-256 no
 * coincide con `AGE_SHA256`.
 */
export async function downloadAgeBinaries(
    arquitectura: AgeArchitecture,
    opciones: DownloadAgeOptions = {},
): Promise<string> {
    const { cacheDir = CACHE_POR_DEFECTO, fetchImpl = fetch as unknown as FetchLike } = opciones;
    const carpeta = join(cacheDir, `${AGE_VERSION}-${arquitectura}`);
    const rutas = PROGRAMAS_DE_AGE.map((programa) => join(carpeta, programa));

    const enCache = await Promise.all(rutas.map((ruta) => readFile(ruta).then(() => true, () => false)));
    if (enCache.every(Boolean)) return carpeta;

    const url = `https://github.com/FiloSottile/age/releases/download/${AGE_VERSION}/age-${AGE_VERSION}-linux-${arquitectura}.tar.gz`;
    let bytes: Buffer;
    try {
        const respuesta = await fetchImpl(url);
        if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
        bytes = Buffer.from(await respuesta.arrayBuffer());
    } catch (causa) {
        const motivo = causa instanceof Error ? causa.message : String(causa);
        throw new Error(
            `No se pudo descargar age ${AGE_VERSION} (${motivo}) y no está en la caché ${carpeta}. ` +
                'Las pruebas de los scripts de copia necesitan red la primera vez.',
        );
    }

    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== AGE_SHA256[arquitectura]) {
        throw new Error(
            `El SHA-256 de ${url} no coincide: se esperaba ${AGE_SHA256[arquitectura]} y llegó ${sha}. No se usa.`,
        );
    }

    const archivos = extractTarEntries(bytes, PROGRAMAS_DE_AGE.map((programa) => `age/${programa}`));
    await mkdir(dirname(carpeta), { recursive: true });
    // Se escribe en una carpeta aparte y se renombra: una descarga a medias no deja una caché que parezca buena
    const temporal = `${carpeta}.tmp-${process.pid}`;
    await rm(temporal, { recursive: true, force: true });
    await mkdir(temporal, { recursive: true });
    for (const programa of PROGRAMAS_DE_AGE) {
        await writeFile(join(temporal, programa), archivos.get(`age/${programa}`) as Buffer, { mode: 0o755 });
    }
    try {
        await rename(temporal, carpeta);
    } catch (error) {
        // Otra ejecución en paralelo la dejó lista primero: se usa la suya
        await rm(temporal, { recursive: true, force: true });
        const lista = await Promise.all(rutas.map((ruta) => readFile(ruta).then(() => true, () => false)));
        if (!lista.every(Boolean)) throw error;
    }
    return carpeta;
}

/** Opciones de `installAgeInContainer`. */
export interface InstallAgeOptions extends DownloadAgeOptions {
    /** Carpeta del contenedor que contendrá `bin/`; por defecto `/tmp/respaldos`. */
    carpeta?: string;
}

/**
 * Deja `age` y `age-keygen` listos en un contenedor, en `<carpeta>/bin`.
 *
 * @param contenedor - Nombre del contenedor en marcha (Linux, amd64 o arm64).
 * @param opciones - Carpeta del contenedor, carpeta de caché y función de descarga (para pruebas).
 * @returns La carpeta del contenedor que hay que anteponer al `PATH`.
 * @throws Si la arquitectura no está soportada, no se pueden obtener los binarios o `docker` falla.
 */
export async function installAgeInContainer(contenedor: string, opciones: InstallAgeOptions = {}): Promise<string> {
    const { carpeta = CARPETA_RESPALDOS_CONTENEDOR, ...descarga } = opciones;
    const arquitectura = await detectContainerArchitecture(contenedor);
    const carpetaLocal = await downloadAgeBinaries(arquitectura, descarga);
    const destino = `${carpeta}/bin`;

    await execInContainer(contenedor, ['mkdir', '-p', destino]);
    for (const programa of PROGRAMAS_DE_AGE) {
        await copyToContainer(join(carpetaLocal, programa), contenedor, `${destino}/${programa}`);
    }
    await execInContainer(contenedor, ['chmod', '755', `${destino}/age`, `${destino}/age-keygen`]);
    return destino;
}

/** Par de claves de age de una prueba. */
export interface AgeKeyPair {
    /** Clave pública (`age1…`), el destinatario de las copias. */
    recipient: string;
    /** Ruta, dentro del contenedor, del archivo con la clave privada. */
    identityPath: string;
}

/** Opciones de `generateAgeKeyPair`. */
export interface GenerateAgeKeyPairOptions {
    /** `true` para una clave X25519 clásica en lugar de la híbrida. Por defecto `false`. */
    clasica?: boolean;
    /** Carpeta del contenedor donde se instaló age; por defecto `/tmp/respaldos`. */
    carpeta?: string;
}

/**
 * Genera un par de claves de age dentro del contenedor, con `age-keygen`. La clave privada se
 * queda en un archivo del contenedor y nunca pasa por el repositorio. Desde age 1.4 la clave por
 * defecto es híbrida poscuántica (ML-KEM-768 + X25519): su clave pública (`age1pq1…`) mide unos
 * 2 000 caracteres. Con `clasica` se genera una X25519 de 62 caracteres (`age1…`).
 *
 * @param contenedor - Contenedor donde ya se instaló age con `installAgeInContainer`.
 * @param nombre - Nombre del archivo de la clave privada (solo letras, números y guiones).
 * @param opciones - Tipo de clave y carpeta del contenedor donde se instaló age.
 * @returns La clave pública y la ruta del archivo de la clave privada.
 * @throws Si el nombre no es válido, age no está instalado o `age-keygen` no devuelve una clave pública.
 */
export async function generateAgeKeyPair(
    contenedor: string,
    nombre: string,
    opciones: GenerateAgeKeyPairOptions = {},
): Promise<AgeKeyPair> {
    const { clasica = false, carpeta: base = CARPETA_RESPALDOS_CONTENEDOR } = opciones;
    if (!/^[A-Za-z0-9-]+$/.test(nombre)) throw new Error(`Nombre de clave no válido: «${nombre}».`);

    const carpeta = `${base}/claves`;
    const identityPath = `${carpeta}/${nombre}.txt`;
    const bin = `${base}/bin`;
    await execInContainer(contenedor, ['mkdir', '-p', carpeta]);
    await execInContainer(contenedor, [`${bin}/age-keygen`, ...(clasica ? ['-pq=false'] : []), '-o', identityPath]);
    const { stdout } = await execInContainer(contenedor, [`${bin}/age-keygen`, '-y', identityPath]);

    const recipient = stdout.trim();
    if (!/^age1[0-9a-z]+$/.test(recipient)) {
        throw new Error('age-keygen no devolvió una clave pública válida.');
    }
    return { recipient, identityPath };
}
