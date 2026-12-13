import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
    AGE_VERSION,
    detectContainerArchitecture,
    downloadAgeBinaries,
    extractTarEntries,
    generateAgeKeyPair,
    installAgeInContainer,
    parseAgeArchitecture,
    type FetchLike,
} from '../age.js';
import { CONTENEDOR_POSTGRES, execInContainer } from '../docker.js';

// Cada prueba con contenedor copia archivos con docker y, con varias suites a la vez, tarda más de 5 s;
// la primera ejecución además descarga unos 19 MB
vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });
const TIEMPO_DESCARGA = 120_000;
// Carpeta propia en el contenedor: otras pruebas usan /tmp/respaldos al mismo tiempo
const CARPETA = '/tmp/respaldos-age-prueba';

const carpetas: string[] = [];

/**
 * Crea una carpeta temporal en el equipo que `afterEach` borra.
 *
 * @returns La ruta de la carpeta.
 */
async function createTempFolder(): Promise<string> {
    const carpeta = await mkdtemp(join(tmpdir(), 'age-prueba-'));
    carpetas.push(carpeta);
    return carpeta;
}

/**
 * Arma un `.tar` mínimo con archivos normales, como el de las publicaciones de age.
 *
 * @param archivos - Ruta y contenido de cada archivo. Una ruta que termina en `/` es una carpeta.
 * @returns Los bytes del `.tar.gz`.
 */
function makeTarGz(archivos: Record<string, string>): Buffer {
    const bloques: Buffer[] = [];
    for (const [ruta, contenido] of Object.entries(archivos)) {
        const datos = Buffer.from(contenido);
        const esCarpeta = ruta.endsWith('/');
        const cabecera = Buffer.alloc(512);
        cabecera.write(ruta, 0, 100, 'utf8');
        cabecera.write(esCarpeta ? '0000000000\0' : `${datos.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
        cabecera.write(esCarpeta ? '5' : '0', 156, 'ascii');
        bloques.push(cabecera, datos, Buffer.alloc((512 - (datos.length % 512)) % 512));
    }
    bloques.push(Buffer.alloc(1024));
    return gzipSync(Buffer.concat(bloques));
}

/**
 * Crea una función de descarga que responde siempre lo mismo y cuenta sus llamadas.
 *
 * @param respuesta - Lo que devuelve: bytes, un estado HTTP de error o un error de red.
 * @returns La función, para pasarla como `fetchImpl`.
 */
function createFetchStub(respuesta: Buffer | { status: number } | Error) {
    return vi.fn<FetchLike>(async () => {
        if (respuesta instanceof Error) throw respuesta;
        if (Buffer.isBuffer(respuesta)) {
            return { ok: true, status: 200, arrayBuffer: async () => respuesta.buffer.slice(respuesta.byteOffset, respuesta.byteOffset + respuesta.byteLength) as ArrayBuffer };
        }
        return { ok: false, status: respuesta.status, arrayBuffer: async () => new ArrayBuffer(0) };
    });
}

afterEach(async () => {
    await Promise.all(carpetas.splice(0).map((carpeta) => rm(carpeta, { recursive: true, force: true })));
});

describe('parseAgeArchitecture', () => {
    it.each([
        ['x86_64\n', 'amd64'],
        ['amd64', 'amd64'],
        ['aarch64', 'arm64'],
        ['arm64\n', 'arm64'],
    ])('traduce %j a %s', (maquina, esperada) => {
        expect(parseAgeArchitecture(maquina)).toBe(esperada);
    });

    it('rechaza una arquitectura sin binario comprobado', () => {
        expect(() => parseAgeArchitecture('armv7l')).toThrow('Arquitectura «armv7l» sin binario de age');
        expect(() => parseAgeArchitecture('')).toThrow('sin binario de age');
    });
});

describe('extractTarEntries', () => {
    it('extrae solo los archivos pedidos, con su contenido exacto', () => {
        const tar = makeTarGz({ 'age/': '', 'age/age': 'binario-age', 'age/LICENSE': 'licencia', 'age/age-keygen': 'k'.repeat(1000) });

        const extraidos = extractTarEntries(tar, ['age/age', 'age/age-keygen']);

        expect([...extraidos.keys()]).toEqual(['age/age', 'age/age-keygen']);
        expect(extraidos.get('age/age')?.toString()).toBe('binario-age');
        expect(extraidos.get('age/age-keygen')?.length).toBe(1000);
    });

    it('lanza un error si falta un archivo pedido', () => {
        const tar = makeTarGz({ 'age/age': 'x' });

        expect(() => extractTarEntries(tar, ['age/age', 'age/age-keygen'])).toThrow('no contiene «age/age-keygen»');
    });

    it('lanza un error si el archivo está truncado', () => {
        const tar = makeTarGz({ 'age/age': 'x'.repeat(5000) });
        const truncado = gzipSync(Buffer.from(gunzipSync(tar).subarray(0, 1000)));

        expect(() => extractTarEntries(truncado, ['age/age'])).toThrow('truncado o dañado');
    });

    it('lanza un error si los bytes no son un .tar.gz', () => {
        expect(() => extractTarEntries(Buffer.from('no es gzip'), ['age/age'])).toThrow();
    });
});

describe('downloadAgeBinaries', () => {
    it('usa la caché sin descargar si los dos programas ya están', async () => {
        const cacheDir = await createTempFolder();
        const carpeta = join(cacheDir, `${AGE_VERSION}-amd64`);
        await mkdir(carpeta, { recursive: true });
        await writeFile(join(carpeta, 'age'), 'a');
        await writeFile(join(carpeta, 'age-keygen'), 'k');
        const fetchImpl = createFetchStub(new Error('no debe descargar'));

        const resultado = await downloadAgeBinaries('amd64', { cacheDir, fetchImpl });

        expect(resultado).toBe(carpeta);
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('rechaza un archivo cuyo SHA-256 no coincide y no guarda nada', async () => {
        const cacheDir = await createTempFolder();
        const fetchImpl = createFetchStub(makeTarGz({ 'age/age': 'falso', 'age/age-keygen': 'falso' }));

        await expect(downloadAgeBinaries('amd64', { cacheDir, fetchImpl })).rejects.toThrow('no coincide');

        expect(await readdir(cacheDir)).toEqual([]);
    });

    it('explica que hace falta red si no hay caché y la descarga falla', async () => {
        const cacheDir = await createTempFolder();
        const fetchImpl = createFetchStub(new Error('getaddrinfo ENOTFOUND github.com'));

        await expect(downloadAgeBinaries('arm64', { cacheDir, fetchImpl })).rejects.toThrow(
            /No se pudo descargar age .*ENOTFOUND.*necesitan red/s,
        );
    });

    it('rechaza una respuesta HTTP de error', async () => {
        const cacheDir = await createTempFolder();
        const fetchImpl = createFetchStub({ status: 404 });

        await expect(downloadAgeBinaries('amd64', { cacheDir, fetchImpl })).rejects.toThrow('HTTP 404');
        expect(await readdir(cacheDir)).toEqual([]);
    });

    it(
        'descarga el binario oficial, comprueba su SHA-256 y la segunda vez usa la caché',
        async () => {
            const cacheDir = await createTempFolder();

            const carpeta = await downloadAgeBinaries('amd64', { cacheDir });
            const age = await readFile(join(carpeta, 'age'));
            expect(age.length).toBeGreaterThan(1_000_000);
            // Un ejecutable de Linux empieza con la firma ELF
            expect(age.subarray(0, 4).toString('latin1')).toBe('\x7fELF');

            const sinRed = createFetchStub(new Error('no debe descargar'));
            expect(await downloadAgeBinaries('amd64', { cacheDir, fetchImpl: sinRed })).toBe(carpeta);
            expect(sinRed).not.toHaveBeenCalled();
        },
        TIEMPO_DESCARGA,
    );
});

describe('age en un contenedor', () => {
    afterAll(async () => {
        await execInContainer(CONTENEDOR_POSTGRES, ['rm', '-rf', CARPETA], { check: false });
    });

    it('detecta la arquitectura del contenedor', async () => {
        expect(['amd64', 'arm64']).toContain(await detectContainerArchitecture(CONTENEDOR_POSTGRES));
    });

    it(
        'instala age, genera un par de claves y cifra y descifra con ellas',
        async () => {
            const bin = await installAgeInContainer(CONTENEDOR_POSTGRES, { carpeta: CARPETA });
            const version = await execInContainer(CONTENEDOR_POSTGRES, [`${bin}/age`, '--version']);
            expect(version.stdout).toContain(AGE_VERSION.slice(1));

            const par = await generateAgeKeyPair(CONTENEDOR_POSTGRES, 'prueba-age', { carpeta: CARPETA });
            expect(par.recipient).toMatch(/^age1[0-9a-z]+$/);
            const clavePrivada = await execInContainer(CONTENEDOR_POSTGRES, ['cat', par.identityPath]);
            expect(clavePrivada.stdout).toMatch(/AGE-SECRET-KEY-(PQ-)?1/);
            expect(par.recipient).not.toContain('AGE-SECRET-KEY');

            const cifrado = await execInContainer(CONTENEDOR_POSTGRES, [`${bin}/age`, '-r', par.recipient], {
                input: 'Niño ñandú',
            });
            expect(cifrado.stdout.startsWith('age-encryption.org/v1')).toBe(true);
            const descifrado = await execInContainer(
                CONTENEDOR_POSTGRES,
                ['bash', '-c', `${bin}/age -r ${par.recipient} | ${bin}/age -d -i ${par.identityPath}`],
                { input: 'Niño ñandú' },
            );
            expect(descifrado.stdout).toBe('Niño ñandú');
        },
        TIEMPO_DESCARGA,
    );

    it('genera también una clave X25519 clásica, corta, que descifra lo que cifra', async () => {
        const bin = await installAgeInContainer(CONTENEDOR_POSTGRES, { carpeta: CARPETA });

        const par = await generateAgeKeyPair(CONTENEDOR_POSTGRES, 'prueba-age-clasica', { clasica: true, carpeta: CARPETA });

        expect(par.recipient).toMatch(/^age1[0-9a-z]{58}$/);
        const ida = await execInContainer(
            CONTENEDOR_POSTGRES,
            ['bash', '-c', `${bin}/age -r ${par.recipient} | ${bin}/age -d -i ${par.identityPath}`],
            { input: 'clásica' },
        );
        expect(ida.stdout).toBe('clásica');
    });

    it('rechaza un nombre de clave con caracteres que no son letras, números o guiones', async () => {
        await expect(generateAgeKeyPair(CONTENEDOR_POSTGRES, '../x')).rejects.toThrow('Nombre de clave no válido');
        await expect(generateAgeKeyPair(CONTENEDOR_POSTGRES, '')).rejects.toThrow('Nombre de clave no válido');
    });
});
