import { ENCABEZADO_CSRF } from '@edwar-motos/shared';
import cors, { type CorsOptions } from 'cors';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Crea los middlewares de CORS de la API (RNF15): solo el origen autorizado recibe las cabeceras,
 * con credenciales, y su consulta previa (`OPTIONS`) se responde con 204 sin seguir la cadena.
 * A cualquier otro origen, y a una petición sin `Origin`, no se le agrega ninguna cabecera
 * `Access-Control-*` y la petición sigue como si CORS no existiera: no se rechaza aquí, es el
 * navegador el que bloquea la respuesta. Todas las respuestas llevan `Vary: Origin`, para que una
 * caché no reutilice la de un origen con otro.
 *
 * @param origenPermitido - Origen exacto del frontend (`protocolo://host[:puerto]`), ya validado.
 * @returns Los middlewares, en el orden en que deben montarse.
 */
export function createCorsMiddleware(origenPermitido: string): RequestHandler[] {
    /**
     * Marca que la respuesta depende del `Origin` de la petición.
     *
     * @param _req - Petición; no se usa.
     * @param res - Respuesta a la que se agrega `Vary: Origin`.
     * @param next - Continúa la cadena.
     */
    function addVaryOrigin(_req: Request, res: Response, next: NextFunction): void {
        res.vary('Origin');
        next();
    }

    const opciones: CorsOptions = {
        // Una función y no un texto ni una lista: con `false`, `cors` no escribe ninguna cabecera ni
        // responde la consulta previa. Con un texto la enviaría a todos los orígenes
        origin: (origen, callback) => callback(null, origen === origenPermitido),
        credentials: true,
        // Lista fija: sin ella `cors` devolvería los encabezados que pida el navegador
        allowedHeaders: ['Content-Type', ENCABEZADO_CSRF],
    };

    return [addVaryOrigin, cors(opciones)];
}
