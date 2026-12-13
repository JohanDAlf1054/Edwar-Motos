import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';

/**
 * Obtiene la ruta que se escribe en el registro: la ruta pedida (`/api/v1/clientes/12`) sin la
 * query string, que puede traer búsquedas con datos personales. Si el cliente pidió con una URI
 * absoluta (`http://usuario:clave@host/api/...`), solo se conserva su ruta: el usuario, la clave y
 * el host no se escriben. No se usa el patrón de la ruta
 * (`/api/v1/clientes/:id`) porque Express restablece `req.baseUrl` cuando un error sale del
 * router, y en los 500 el patrón saldría incompleto. Por eso los valores que viajen en la ruta
 * quedan en el registro: ningún dato personal ni secreto debe ir en la ruta, sino en el cuerpo.
 *
 * @param req - Petición atendida.
 * @returns La ruta para el registro, o `(ruta no interpretable)` si la URI pedida no es válida.
 */
export function getLoggedRoute(req: Request): string {
    const pedida = req.originalUrl;
    if (pedida.startsWith('/')) {
        return pedida.split('?')[0] ?? '';
    }

    try {
        return new URL(pedida).pathname;
    } catch {
        return '(ruta no interpretable)';
    }
}

/**
 * Crea el middleware del registro técnico (sección 8.10 de la arquitectura). Escribe una sola
 * línea por petición, al terminar, con estos campos y ninguno más: `metodo`, `ruta`, `estado`,
 * `duracionMs` y `usuarioId`. No lee cabeceras, cookies, cuerpo ni query string, así que no puede
 * filtrar contraseñas, tokens ni datos personales.
 *
 * - `usuarioId` lo fija la autenticación en `res.locals.usuarioId`; mientras no lo haya (o si no
 *   es un número) vale `null`.
 * - El nivel depende del estado: `error` desde 500, `warn` en 4xx e `info` en los demás casos.
 * - Si el cliente corta la conexión antes de recibir la respuesta se registra igual, una sola vez,
 *   con `abortada: true` y el estado que tenía la respuesta en ese momento (que no llegó a
 *   enviarse). Como no fue un éxito, el nivel es al menos `warn`.
 *
 * @param logger - Logger donde se escribe la línea.
 * @returns El middleware, que debe montarse antes de las demás rutas y de `express.json()`.
 */
export function createRequestLogger(logger: Logger) {
    /**
     * Toma la hora de inicio y registra la petición cuando la respuesta se cierra.
     *
     * @param req - Petición entrante.
     * @param res - Respuesta; se escucha su cierre.
     * @param next - Continúa con el siguiente middleware.
     */
    return function logRequest(req: Request, res: Response, next: NextFunction): void {
        const inicio = process.hrtime.bigint();

        res.once('close', () => {
            const duracionMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e4) / 100;
            const usuarioId: unknown = res.locals.usuarioId;
            const abortada = !res.writableFinished;
            const nivel = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 || abortada ? 'warn' : 'info';

            logger[nivel](
                {
                    metodo: req.method,
                    ruta: getLoggedRoute(req),
                    estado: res.statusCode,
                    duracionMs,
                    usuarioId: typeof usuarioId === 'number' ? usuarioId : null,
                    ...(abortada ? { abortada: true } : {}),
                },
                'peticion',
            );
        });

        next();
    };
}
