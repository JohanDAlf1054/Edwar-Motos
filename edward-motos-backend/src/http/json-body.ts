import type express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../errors/api-error.js';

/** Opciones de `express.json()`. */
type JsonOptions = NonNullable<Parameters<typeof express.json>[0]>;

const MEDIA_TYPE_JSON = 'application/json';
const CODIFICACIONES_ADMITIDAS = new Set(['utf-8', 'utf8']);
const MENSAJE_TIPO_NO_SOPORTADO = 'El cuerpo de la petición debe enviarse como JSON (application/json) en UTF-8.';
const MENSAJE_BOM = 'El cuerpo de la petición no debe comenzar con una marca de orden de bytes (BOM).';

/**
 * Indica si la petición trae cuerpo: el encabezado `Transfer-Encoding` o un `Content-Length` mayor que 0.
 *
 * @param req - Petición que se examina.
 * @returns `true` si trae cuerpo.
 */
function hasRequestBody(req: Request): boolean {
    if (req.headers['transfer-encoding'] !== undefined) {
        return true;
    }
    return Number(req.headers['content-length'] ?? 0) > 0;
}

/**
 * Extrae el juego de caracteres declarado en un `Content-Type` (`charset=...`), sin comillas y en minúsculas.
 *
 * @param contentType - Valor del encabezado `Content-Type`.
 * @returns El juego de caracteres declarado, o `undefined` si no declara ninguno.
 */
function readDeclaredCharset(contentType: string): string | undefined {
    const coincidencia = /;\s*charset\s*=\s*"?([^";\s]+)"?/i.exec(contentType);
    return coincidencia?.[1]?.toLowerCase();
}

/**
 * Middleware que exige que todo cuerpo recibido en `/api` sea JSON en UTF-8. Una petición sin
 * cuerpo pasa sin revisarse. Va antes de `express.json()`, que ignora en silencio un cuerpo de otro
 * tipo (`text/plain`, `application/vnd.api+json`, sin `Content-Type`) y lo deja `undefined`, y que
 * decodifica UTF-16 y UTF-32 aunque la API solo admite UTF-8.
 *
 * @param req - Petición que se examina.
 * @param _res - Respuesta; no se usa.
 * @param next - Continúa con el lector del cuerpo.
 * @throws {ApiError} `TIPO_NO_SOPORTADO` (415) si trae cuerpo y su tipo no es `application/json`, o si
 *   declara un juego de caracteres distinto de UTF-8.
 */
export function requireJsonContent(req: Request, _res: Response, next: NextFunction): void {
    if (!hasRequestBody(req)) {
        next();
        return;
    }

    const contentType = req.headers['content-type'] ?? '';
    const mediaType = contentType.split(';')[0]?.trim().toLowerCase();
    const charset = readDeclaredCharset(contentType);
    if (mediaType !== MEDIA_TYPE_JSON || (charset !== undefined && !CODIFICACIONES_ADMITIDAS.has(charset))) {
        throw new ApiError('TIPO_NO_SOPORTADO', MENSAJE_TIPO_NO_SOPORTADO);
    }
    next();
}

/**
 * Opción `verify` de `express.json()`: rechaza un cuerpo que empiece con la marca de orden de bytes
 * de UTF-8 (`EF BB BF`) o de UTF-16 (`FF FE`, `FE FF`). Un BOM no es parte del texto del usuario y
 * `express.json()` lo descartaría en silencio.
 *
 * @param _req - Petición; no se usa.
 * @param _res - Respuesta; no se usa.
 * @param cuerpo - Bytes del cuerpo, antes de decodificarse.
 * @throws {Error} Con `status` 415 y `type` de texto, que el manejador de errores convierte en
 *   `TIPO_NO_SOPORTADO`, si el cuerpo empieza con un BOM.
 */
export const rejectByteOrderMark: NonNullable<JsonOptions['verify']> = function rejectByteOrderMark(_req, _res, cuerpo): void {
    const utf8 = cuerpo[0] === 0xef && cuerpo[1] === 0xbb && cuerpo[2] === 0xbf;
    const utf16 = (cuerpo[0] === 0xff && cuerpo[1] === 0xfe) || (cuerpo[0] === 0xfe && cuerpo[1] === 0xff);
    if (utf8 || utf16) {
        throw Object.assign(new Error(MENSAJE_BOM), { status: 415, type: 'charset.unsupported' });
    }
};
