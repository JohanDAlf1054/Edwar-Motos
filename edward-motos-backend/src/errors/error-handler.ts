import type { ErrorCampo, RespuestaError } from '@edwar-motos/shared';
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import type { Logger } from 'pino';
import { getLoggedRoute } from '../logging/request-logger.js';
import { ApiError } from './api-error.js';

const MENSAJES_CUERPO: Record<string, string> = {
    'entity.parse.failed': 'El cuerpo de la petición no es un JSON válido.',
};
const MENSAJE_CUERPO_ILEGIBLE = 'No se pudo leer el cuerpo de la petición.';
const MENSAJE_CUERPO_DEMASIADO_GRANDE = 'El cuerpo de la petición es demasiado grande.';
const MENSAJE_TIPO_NO_SOPORTADO = 'La codificación o el formato del cuerpo de la petición no es compatible.';
const CODIGO_ERROR_DE_DESCOMPRESION = /^(Z_|ERR__ERROR_FORMAT|ERR_BROTLI|ZSTD_)/;
const MENSAJE_PARAMETRO_ILEGIBLE = 'Un parámetro de la ruta no tiene un formato válido.';
const CUERPO_ERROR_INTERNO: RespuestaError = {
    codigo: 'ERROR_INTERNO',
    mensaje: 'Ocurrió un error interno. Inténtalo de nuevo.',
};
const RESPALDO_ERROR_INTERNO = JSON.stringify(CUERPO_ERROR_INTERNO);

/**
 * Convierte en un error de la API los únicos fallos del cliente que Express genera antes de
 * llegar a un controlador:
 *
 * - Lectura del cuerpo: traen un `status` 4xx y un `type` de texto, como `entity.parse.failed`.
 *   Con estado 413 (cuerpo demasiado grande) se responde `CUERPO_DEMASIADO_GRANDE`; con 415
 *   (codificación o juego de caracteres no admitido), `TIPO_NO_SOPORTADO`; con cualquier otro 4xx
 *   (JSON mal formado, petición abortada…), `VALIDACION` sobre el campo `cuerpo`.
 * - Cuerpo comprimido que no se puede descomprimir (gzip, deflate, br, zstd): `status` 400 y un `code` de zlib.
 *   Se responde `VALIDACION` sobre el campo `cuerpo`.
 * - Parámetro de ruta mal codificado (`/clientes/%E0%A4%A`): es un `URIError` con `status` 400. Se
 *   responde `VALIDACION` sobre el campo `parametros`.
 *
 * Cualquier otro error, aunque traiga un `status`, no se reconoce: es un fallo del servidor.
 *
 * @param error - Valor capturado por Express.
 * @returns Un `ApiError`, o `undefined` si no es uno de esos fallos.
 */
function toClientError(error: unknown): ApiError | undefined {
    if (typeof error !== 'object' || error === null) {
        return undefined;
    }
    const { status, type, code } = error as { status?: unknown; type?: unknown; code?: unknown };

    let campo: string;
    let mensaje: string;
    if (typeof type === 'string' && status === 413) {
        return new ApiError('CUERPO_DEMASIADO_GRANDE', MENSAJE_CUERPO_DEMASIADO_GRANDE);
    } else if (typeof type === 'string' && status === 415) {
        return new ApiError('TIPO_NO_SOPORTADO', MENSAJE_TIPO_NO_SOPORTADO);
    } else if (typeof type === 'string' && typeof status === 'number' && status >= 400 && status < 500) {
        campo = 'cuerpo';
        mensaje = MENSAJES_CUERPO[type] ?? MENSAJE_CUERPO_ILEGIBLE;
    } else if (status === 400 && typeof code === 'string' && CODIGO_ERROR_DE_DESCOMPRESION.test(code)) {
        // Cuerpo comprimido (gzip, deflate o br) que no se puede descomprimir: trae status 400 y el
        // código de zlib, pero no el `type` de texto de los demás fallos de lectura
        campo = 'cuerpo';
        mensaje = MENSAJE_CUERPO_ILEGIBLE;
    } else if (error instanceof URIError && status === 400) {
        campo = 'parametros';
        mensaje = MENSAJE_PARAMETRO_ILEGIBLE;
    } else {
        return undefined;
    }

    return new ApiError('VALIDACION', 'Los datos enviados no son válidos.', [{ campo, mensaje }]);
}

/**
 * Arma el cuerpo de una respuesta de error con el formato uniforme de la API.
 *
 * @param error - Error previsto que se responde.
 * @returns `{ codigo, mensaje }`, más `errores` solo en los errores de validación.
 */
function toErrorBody(error: ApiError): RespuestaError {
    if (error.codigo === 'VALIDACION') {
        return { codigo: 'VALIDACION', mensaje: error.message, errores: error.errores as ErrorCampo[] };
    }
    return { codigo: error.codigo, mensaje: error.message };
}

/**
 * Crea el manejador de errores de Express (va después de todas las rutas). Responde siempre con
 * `{ codigo, mensaje, errores? }`:
 *
 * - `ApiError`: su código, su estado HTTP y su mensaje. Si su estado es 5xx (`ERROR_INTERNO`),
 *   además se escribe en el registro con su detalle.
 * - Errores del cliente que Express genera antes de las rutas (JSON roto, cuerpo demasiado grande,
 *   parámetro de ruta mal codificado): 400 `VALIDACION`.
 * - Cualquier otro valor lanzado: 500 `ERROR_INTERNO` con un mensaje genérico.
 *
 * El detalle de los errores 5xx (mensaje y stack, completos) solo se escribe en el registro técnico,
 * nunca en la respuesta. Se conserva el mensaje completo a propósito, para poder diagnosticar: los
 * errores de las bases de datos pueden traer valores que envió el usuario, como un correo o una
 * cédula, así que el registro técnico debe tratarse como información con acceso restringido.
 *
 * Si la respuesta ya empezó a enviarse, registra el error y delega en el manejador por defecto de
 * Express, que cierra la conexión.
 *
 * @param logger - Logger donde se escribe el detalle de los errores 5xx.
 * @returns El manejador de errores.
 */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
    /**
     * Escribe el detalle de un error del servidor en el registro técnico.
     *
     * @param error - Error que se registra, completo.
     * @param req - Petición, para el método y la ruta.
     * @param mensaje - Texto corto que identifica el tipo de error.
     */
    function logServerError(error: unknown, req: Request, mensaje: string): void {
        logger.error({ err: error, metodo: req.method, ruta: getLoggedRoute(req) }, mensaje);
    }

    /**
     * Envía el cuerpo del error. Si no se puede serializar (un valor imposible de convertir a JSON),
     * lo registra y envía en su lugar un 500 fijo, para que la respuesta nunca termine en el HTML
     * de Express, que puede mostrar rutas del servidor.
     *
     * @param res - Respuesta en la que se escribe.
     * @param req - Petición, para el registro.
     * @param estado - Estado HTTP del error.
     * @param cuerpo - Cuerpo con el formato uniforme.
     */
    function sendErrorBody(res: Response, req: Request, estado: number, cuerpo: RespuestaError): void {
        try {
            res.status(estado).json(cuerpo);
        } catch (falla) {
            logServerError(falla, req, 'no se pudo serializar la respuesta de error');
            res.status(500).type('application/json').send(RESPALDO_ERROR_INTERNO);
        }
    }

    /**
     * Responde el error con el formato uniforme.
     *
     * @param error - Valor lanzado o pasado a `next`.
     * @param req - Petición, para el registro del error.
     * @param res - Respuesta en la que se escribe el error.
     * @param next - Delegación cuando la respuesta ya empezó a enviarse.
     */
    return function respondError(error: unknown, req: Request, res: Response, next: NextFunction): void {
        if (res.headersSent) {
            logServerError(error, req, 'error con la respuesta ya iniciada');
            next(error);
            return;
        }

        const previsto = error instanceof ApiError ? error : toClientError(error);
        if (previsto) {
            if (previsto.estado >= 500) {
                logServerError(previsto, req, 'error interno previsto');
            }
            sendErrorBody(res, req, previsto.estado, toErrorBody(previsto));
            return;
        }

        logServerError(error, req, 'error no previsto');
        sendErrorBody(res, req, 500, CUERPO_ERROR_INTERNO);
    };
}

/**
 * Responde 404 `NO_ENCONTRADO` en JSON. Se monta con `app.use('/api', ...)` después de todas las
 * rutas de la API, para que una ruta inexistente no termine en el HTML por defecto de Express.
 * Un método no admitido en una ruta existente también termina aquí: los códigos de error no
 * incluyen un 405.
 *
 * @param _req - Petición; no se usa.
 * @param res - Respuesta en la que se escribe el error.
 */
export const respondNotFound: RequestHandler = function respondNotFound(_req, res): void {
    res.status(404).json({ codigo: 'NO_ENCONTRADO', mensaje: 'La ruta solicitada no existe.' });
};
