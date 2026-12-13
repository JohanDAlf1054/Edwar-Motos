// Copia la web compilada a la API: pnpm --filter edward-motos-backend copy-web
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { cp, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { DEFAULT_WEB_ROOT } from '../http/web-static.js';

/** Carpeta `dist` de la web, que genera `pnpm build:web`. */
export const WEB_DIST = path.resolve(import.meta.dirname, '..', '..', '..', 'edward-motos-frontend', 'dist');

/**
 * Confirma que una ruta es exactamente la carpeta `public` de esta API antes de borrarla, para
 * que un error al armar los argumentos nunca vacíe otra carpeta, ni siquiera la `public` de otro
 * clon del repositorio. Las rutas se resuelven antes de compararlas (no importan las barras
 * finales ni los `..`) y en Windows no distinguen mayúsculas.
 *
 * @param target - Ruta que se va a reemplazar.
 * @param allowedTarget - La única carpeta que se permite reemplazar; por defecto,
 *   `edward-motos-backend/public`. Solo las pruebas la cambian.
 * @throws {Error} Si `target` no es `allowedTarget`.
 */
export function assertWebTarget(target: string, allowedTarget: string = DEFAULT_WEB_ROOT): void {
    if (path.relative(path.resolve(allowedTarget), path.resolve(target)) !== '') {
        throw new Error(`Se niega a borrar «${target}»: solo reemplaza ${allowedTarget}.`);
    }
}

/**
 * Indica si una ruta está dentro de otra o es la misma.
 *
 * @param inner - Ruta que se comprueba.
 * @param outer - Ruta que la contendría.
 * @returns `true` si `inner` es `outer` o está dentro de ella.
 */
function isSameOrInside(inner: string, outer: string): boolean {
    const relative = path.relative(path.resolve(outer), path.resolve(inner));
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Indica si una carpeta contiene una web completa, es decir, un `index.html` que sea un archivo.
 *
 * @param folder - Carpeta que se comprueba.
 * @returns `true` si `folder/index.html` existe y es un archivo.
 */
async function hasIndexHtml(folder: string): Promise<boolean> {
    return stat(path.join(folder, 'index.html')).then(
        (info) => info.isFile(),
        () => false,
    );
}

const INTENTOS_RENOMBRAR = 10;
const ESPERA_RENOMBRAR_MS = 50;

/**
 * Cambia la carpeta temporal por la carpeta destino. Con copias simultáneas, otra copia puede
 * estar reemplazando el destino en ese instante (en Windows el renombrado falla con `EPERM`), así
 * que reintenta unas veces. Si en algún momento el destino ya tiene la web completa, termina sin
 * error: la otra copia hizo el trabajo.
 *
 * @param temp - Carpeta temporal con la copia completa.
 * @param target - Carpeta destino, que ya no debe existir salvo que otra copia la haya creado.
 * @returns Una promesa que se resuelve cuando `target` tiene la web.
 * @throws {Error} El último error de `rename`, si tras los reintentos `target` sigue sin web.
 */
async function renameWithRetry(temp: string, target: string): Promise<void> {
    for (let intento = 1; ; intento++) {
        try {
            await rename(temp, target);
            return;
        } catch (error) {
            if (await hasIndexHtml(target)) {
                return;
            }
            if (intento >= INTENTOS_RENOMBRAR) {
                throw error;
            }
            await sleep(ESPERA_RENOMBRAR_MS);
        }
    }
}

/**
 * Copia la web compilada a la carpeta `public` de la API, reemplazando lo que hubiera.
 *
 * Copia primero a una carpeta temporal hermana de `target` y solo después la cambia por `target`,
 * así un fallo a mitad de la copia (disco lleno, Ctrl+C) deja la web anterior intacta. Si dos
 * copias corren a la vez, reintentan el cambio y terminan sin error con la web completa.
 *
 * @param opciones - Origen y destino de la copia.
 * @param opciones.source - Carpeta `dist` de la web; debe contener `index.html`.
 * @param opciones.target - Carpeta `public` de la API; por defecto, `edward-motos-backend/public`.
 * @param opciones.allowedTarget - La única carpeta que se permite reemplazar; por defecto,
 *   `edward-motos-backend/public`. Solo las pruebas la cambian.
 * @returns Una promesa que se resuelve cuando termina la copia.
 * @throws {Error} Si `target` no es `allowedTarget`, si `source` no tiene `index.html` (la web no
 *   se compiló) o si `source` y `target` son la misma carpeta o una contiene a la otra. En esos
 *   casos no borra nada. Si la copia falla, relanza el error y deja `target` como estaba.
 */
export async function copyWebDist({
    source = WEB_DIST,
    target = DEFAULT_WEB_ROOT,
    allowedTarget = DEFAULT_WEB_ROOT,
}: { source?: string; target?: string; allowedTarget?: string } = {}): Promise<void> {
    assertWebTarget(target, allowedTarget);

    if (!(await hasIndexHtml(source))) {
        throw new Error(`No hay web compilada en «${source}»: ejecuta primero pnpm build:web.`);
    }

    if (isSameOrInside(source, target) || isSameOrInside(target, source)) {
        throw new Error(`El origen «${source}» y el destino «${target}» no pueden ser la misma carpeta ni contenerse.`);
    }

    const temp = `${path.resolve(target)}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;

    try {
        await mkdir(path.dirname(temp), { recursive: true });
        await cp(source, temp, { recursive: true });
        await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });

        await renameWithRetry(temp, target);
    } finally {
        await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
}

/**
 * Indica si un módulo se está ejecutando como script (`tsx archivo.ts`) y no importado, por
 * ejemplo desde las pruebas. Compara las rutas reales de los dos archivos, así que no le afectan
 * las mayúsculas de la letra de unidad en Windows ni los enlaces simbólicos.
 *
 * @param moduleUrl - `import.meta.url` del módulo.
 * @param entryPath - Ruta del script de entrada (`process.argv[1]`), o `undefined` si no hay.
 * @returns `true` si el módulo es el punto de entrada.
 */
export function isEntryModule(moduleUrl: string, entryPath: string | undefined): boolean {
    if (!entryPath) {
        return false;
    }

    try {
        return realpathSync.native(fileURLToPath(moduleUrl)) === realpathSync.native(path.resolve(entryPath));
    } catch {
        return false;
    }
}

if (isEntryModule(import.meta.url, process.argv[1])) {
    try {
        await copyWebDist();
        console.log(`Web copiada a ${DEFAULT_WEB_ROOT}`);
    } catch (error) {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    }
}
