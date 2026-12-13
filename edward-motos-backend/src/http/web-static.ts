import { statSync } from 'node:fs';
import path from 'node:path';
import express, {
    type ErrorRequestHandler,
    type Request,
    type RequestHandler,
    type Response,
} from 'express';

/** Carpeta donde `pnpm build:prod` deja la web compilada: `edward-motos-backend/public`. */
export const DEFAULT_WEB_ROOT = path.resolve(import.meta.dirname, '..', '..', 'public');

const CACHE_LARGA = 'public, max-age=31536000, immutable';
const SIN_CACHE = 'no-cache';
const RUTA_API = /^\/api(\/|$)/i;
const RUTA_ASSETS = /^\/assets(\/|$)/i;

/**
 * Errores que lanzó `express.static` al servir un archivo. `respondStaticError` solo responde estos:
 * un 4xx que llega de antes en la cadena (el JSON roto de `express.json()`, un cuerpo comprimido
 * corrupto, un parámetro mal codificado) también trae un `status`, pero es del manejador de errores
 * de la API y debe salir con su formato uniforme, no como un 4xx vacío.
 */
const staticFileErrors = new WeakSet<object>();

/** Error del envío de un archivo (`send`): trae el estado HTTP y, a veces, cabeceras propias. */
type SendError = NodeJS.ErrnoException & { status?: number; headers?: Record<string, string> };

/**
 * Indica si una carpeta contiene un `index.html` que sea un archivo.
 *
 * @param root - Carpeta de la web, en ruta absoluta.
 * @returns `true` si `root/index.html` existe y es un archivo; `false` si no existe, es una
 *   carpeta o no se puede leer.
 */
function hasIndexHtml(root: string): boolean {
    try {
        return statSync(path.join(root, 'index.html')).isFile();
    } catch {
        return false;
    }
}

/**
 * Indica si un error del envío de un archivo es un 4xx del cliente que debe responderse tal cual
 * (rango no satisfacible, precondición fallida...). El 404 no cuenta: sigue su camino normal.
 *
 * @param error - Error recibido al enviar un archivo.
 * @returns `true` si trae un estado HTTP entre 400 y 499, salvo el 404.
 */
function isClientSendError(error: unknown): error is SendError & { status: number } {
    const status = (error as SendError | null)?.status;
    return typeof status === 'number' && status >= 400 && status < 500 && status !== 404;
}

/**
 * Responde un 4xx del envío de un archivo (416 o 412, por ejemplo) con su estado y las cabeceras
 * propias del error (`Content-Range` en el 416), sin cuerpo. Quita las cabeceras del archivo que
 * ya se hubieran fijado, y en especial la caché larga de `assets/`: un error no debe quedar
 * guardado por un año.
 *
 * @param res - Respuesta en la que se escribe el error.
 * @param error - Error del envío, con un estado 4xx.
 */
function respondSendError(res: Response, error: SendError & { status: number }): void {
    if (!res.headersSent) {
        for (const nombre of ['Content-Type', 'Content-Length', 'ETag', 'Last-Modified']) {
            res.removeHeader(nombre);
        }
        for (const [nombre, valor] of Object.entries(error.headers ?? {})) {
            res.setHeader(nombre, valor);
        }
        res.setHeader('Cache-Control', SIN_CACHE);
        res.status(error.status);
    }

    res.end();
}

/**
 * Manejador de errores de los archivos estáticos: responde los 4xx del envío de un archivo
 * (`express.static`) y deja pasar todo lo demás, incluidos los 4xx de lectura del cuerpo de
 * peticiones anteriores, al manejador de errores de la API.
 *
 * @param error - Error lanzado al servir un archivo.
 * @param _req - Petición; no se usa.
 * @param res - Respuesta en la que se escribe el error.
 * @param next - Recibe el error si no es un 4xx del envío.
 */
const respondStaticError: ErrorRequestHandler = function respondStaticError(error, _req, res, next): void {
    if (typeof error === 'object' && error !== null && staticFileErrors.has(error) && isClientSendError(error)) {
        respondSendError(res, error);
        return;
    }

    next(error);
};

/**
 * Crea los middlewares que sirven la web compilada: los archivos de `webRoot` y, para toda
 * ruta de navegación que no sea de la API, el `index.html` de la SPA.
 *
 * - `assets/**` (archivos con hash en el nombre) se cachea por un año, como `immutable`.
 * - `index.html` y el resto de archivos llevan `no-cache`: se revalidan con ETag en cada visita.
 * - El respaldo a `index.html` solo atiende GET y HEAD, y deja pasar `/api` (sin distinguir
 *   mayúsculas, como el enrutado de Express) y `/assets`: un archivo con hash que ya no existe
 *   debe dar 404 y no HTML.
 * - Un `Range` no satisfacible o un `If-Match` que no coincide responden 416 y 412 sin cuerpo y
 *   sin caché, no 500.
 * - `webRoot` puede ser relativo (se resuelve contra el directorio de trabajo) y puede estar bajo
 *   una carpeta que empiece por punto.
 *
 * @param webRoot - Carpeta con la web compilada. Por defecto, `edward-motos-backend/public`.
 * @returns Los middlewares, en el orden en que deben montarse, o `null` si `webRoot` no tiene un
 *   `index.html` que sea un archivo (desarrollo y pruebas: la API no sirve la web).
 */
export function createWebStatic(
    webRoot: string = DEFAULT_WEB_ROOT,
): (RequestHandler | ErrorRequestHandler)[] | null {
    const root = path.resolve(webRoot);

    if (!hasIndexHtml(root)) {
        return null;
    }

    /**
     * Fija el `Cache-Control` de un archivo estático: un año para `assets/**` y `no-cache` para
     * el resto.
     *
     * @param res - Respuesta del archivo que se está enviando.
     * @param filePath - Ruta absoluta del archivo en disco.
     */
    function setCacheHeaders(res: Response, filePath: string): void {
        const relative = path.relative(root, filePath).split(path.sep).join('/');
        res.setHeader('Cache-Control', relative.startsWith('assets/') ? CACHE_LARGA : SIN_CACHE);
    }

    const serveFile = express.static(root, { index: false, setHeaders: setCacheHeaders });

    /**
     * Sirve un archivo de la web y marca los errores que `express.static` produce, para que
     * `respondStaticError` los reconozca como propios.
     *
     * @param req - Petición entrante.
     * @param res - Respuesta en la que se envía el archivo.
     * @param next - Continúa la cadena; recibe el error del envío, ya marcado, si lo hay.
     */
    function files(req: Request, res: Response, next: (error?: unknown) => void): void {
        serveFile(req, res, (error?: unknown) => {
            if (typeof error === 'object' && error !== null) {
                staticFileErrors.add(error);
            }
            next(error);
        });
    }

    /**
     * Responde `index.html` a las rutas de navegación de la SPA.
     *
     * @param req - Petición entrante.
     * @param res - Respuesta; recibe `index.html` con `Cache-Control: no-cache`.
     * @param next - Pasa el control cuando la ruta no es de la SPA (método distinto de GET y
     *   HEAD, ruta de `/api` o de `/assets`), cuando `index.html` ya no existe (404 por defecto de
     *   Express) o, con un error, si el envío falla por otra causa. Un cliente que aborta la
     *   conexión no es un error de la API y se ignora, y un 4xx del envío (416, 412) se responde
     *   aquí mismo.
     */
    function sendIndexHtml(req: Request, res: Response, next: (error?: unknown) => void): void {
        if (
            (req.method !== 'GET' && req.method !== 'HEAD') ||
            RUTA_API.test(req.path) ||
            RUTA_ASSETS.test(req.path)
        ) {
            next();
            return;
        }

        /**
         * Decide qué hacer cuando termina el envío de `index.html`.
         *
         * @param error - Error del envío, o `undefined` si salió bien.
         */
        function finishSend(error?: SendError): void {
            if (!error || error.code === 'ECONNABORTED' || error.code === 'ECANCELED') {
                return;
            }

            if (isClientSendError(error)) {
                respondSendError(res, error);
                return;
            }

            // La web desapareció con la API en marcha (por ejemplo, mientras `copy-web` la reemplaza)
            next(error.code === 'ENOENT' || error.status === 404 ? undefined : error);
        }

        // Con `root`, `send` revisa los puntos solo en `index.html` y no en la ruta absoluta: la
        // web puede estar bajo una carpeta oculta (.claude/worktrees/...) y la ruta puede ser relativa
        res.sendFile('index.html', { root, dotfiles: 'allow', headers: { 'Cache-Control': SIN_CACHE } }, finishSend);
    }

    return [files, sendIndexHtml, respondStaticError];
}
