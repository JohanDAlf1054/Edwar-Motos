import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Ejecuta git y devuelve su salida estándar.
 *
 * @param args - Argumentos de git.
 * @param cwd - Carpeta desde la que se ejecuta.
 * @returns La salida estándar, como texto.
 * @throws Si git no existe o termina con un código distinto de 0.
 */
export function runGit(args: string[], cwd: string): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

/**
 * Busca la raíz del repositorio de este proyecto desde una carpeta. Solo la da por buena si
 * contiene `edward-motos-backend/package.json`, para no tomar la raíz de otro repositorio que
 * contenga esta carpeta.
 *
 * @param startDir - Carpeta desde la que se pregunta a git.
 * @returns La ruta de la raíz, o `undefined` si git no está disponible, no hay un repositorio o no es el de este proyecto.
 */
export function findRepositoryRoot(startDir: string): string | undefined {
    try {
        const raiz = runGit(['rev-parse', '--show-toplevel'], startDir).trim();
        return existsSync(path.join(raiz, 'edward-motos-backend', 'package.json')) ? raiz : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Lista los archivos de entorno que git versiona: los que se llaman `.env` o empiezan por `.env.`,
 * sin distinguir mayúsculas (en Windows `.ENV` es el mismo archivo).
 *
 * @param raiz - Raíz del repositorio.
 * @returns Las rutas, relativas a la raíz y con `/`.
 * @throws Si git falla.
 */
export function listTrackedEnvFiles(raiz: string): string[] {
    return runGit(['ls-files', '-z'], raiz)
        .split('\0')
        .filter((ruta) => /^\.env(\.|$)/i.test(path.posix.basename(ruta)));
}

/**
 * Pregunta a git si una ruta está ignorada.
 *
 * @param raiz - Raíz del repositorio.
 * @param ruta - Ruta relativa a la raíz.
 * @returns `true` si git la ignora; `false` si no (también si está versionada).
 * @throws Si git falla por un motivo distinto de «no está ignorada» (código 1).
 */
export function isIgnoredByGit(raiz: string, ruta: string): boolean {
    try {
        runGit(['check-ignore', '-q', ruta], raiz);
        return true;
    } catch (error) {
        if ((error as { status?: number }).status === 1) return false;
        throw error;
    }
}

/**
 * Lee los valores con que un archivo `.env.example` declara una variable, ignorando los comentarios.
 * Devuelve todas las declaraciones, no solo la primera: al copiar el archivo a `.env`, Node toma la
 * última, así que una declaración repetida con valor no debe pasar inadvertida.
 *
 * @param archivo - Ruta del archivo.
 * @param variable - Nombre de la variable.
 * @returns El texto a la derecha del `=` de cada declaración, en orden y sin espacios en los extremos; vacío si no se declara.
 * @throws Si el archivo no se puede leer.
 */
export function readExampleValues(archivo: string, variable: string): string[] {
    return readFileSync(archivo, 'utf8')
        .split(/\r?\n/)
        .filter((texto) => texto.startsWith(`${variable}=`))
        .map((texto) => texto.slice(variable.length + 1).trim());
}

/**
 * Indica si el valor de la variable `CI` significa «estamos en integración continua»: está definida
 * y no es vacía, `0` ni `false` (sin distinguir mayúsculas).
 *
 * @param valor - Valor de `process.env.CI`, o `undefined` si no existe.
 * @returns `true` si se considera integración continua.
 */
export function isCiEnvironment(valor: string | undefined): boolean {
    if (valor === undefined) return false;
    const normalizado = valor.trim().toLowerCase();
    return normalizado !== '' && normalizado !== '0' && normalizado !== 'false';
}
