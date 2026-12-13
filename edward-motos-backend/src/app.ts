import express, { type Request, type Response, type Router } from 'express';
import type { Logger } from 'pino';
import { z } from 'zod';
import { env } from './config/env.js';
import { replaceBigIntInJson } from './db/bigint.js';
import { pingMongo } from './db/mongo.js';
import { pingPostgres } from './db/prisma.js';
import { createErrorHandler, respondNotFound } from './errors/error-handler.js';
import { checkHealth, type HealthChecks } from './health.js';
import { createCorsMiddleware } from './http/cors.js';
import { requireJsonContent, rejectByteOrderMark } from './http/json-body.js';
import { parseQueryString } from './http/query-string.js';
import { createWebStatic, DEFAULT_WEB_ROOT } from './http/web-static.js';
import { logger as defaultLogger } from './logging/default-logger.js';
import { createRequestLogger } from './logging/request-logger.js';
import { createV1Router } from './routes.js';

// Configuración global de Zod, una sola vez al cargar el módulo: deja en español los mensajes de
// validación de todos los esquemas, también los de @edwar-motos/shared, que comparten esta copia de Zod
z.config(z.locales.es());

/**
 * Construye la aplicación Express con su configuración y rutas, sin ponerla a escuchar,
 * para que las pruebas puedan usarla sin abrir un puerto. No abre conexiones: MongoDB se
 * conecta aparte con `connectMongo`.
 *
 * Orden de la cadena: registro técnico de la petición, CORS de `/api` (solo si hay un origen
 * autorizado), exigencia de JSON en UTF-8 para todo cuerpo de
 * `/api` (415 si no lo es), lectura del cuerpo JSON, `GET /api/health`,
 * rutas de `/api/v1` (primero las públicas y después, detrás de `requireAuth`, las protegidas),
 * 404 en JSON para cualquier otra ruta de `/api`, la web compilada (solo si
 * `webRoot` tiene `index.html`) y manejador de errores.
 * Además deja en español los mensajes de validación de Zod.
 *
 * @param opciones - Opciones de la aplicación.
 * @param opciones.healthChecks - Comprobaciones que usa `GET /api/health`; por defecto, las
 *   de PostgreSQL y MongoDB. Las pruebas las reemplazan para simular fallos.
 * @param opciones.logger - Logger del registro técnico; por defecto, el de la API. Las pruebas
 *   pasan uno que escribe en memoria.
 * @param opciones.extraPublicRoutes - Función que agrega rutas públicas (sin autenticación) a `/api/v1` antes del
 *   404 y del manejador de errores. Las pruebas la usan para montar rutas auxiliares.
 * @param opciones.extraProtectedRoutes - Igual que `extraPublicRoutes`, pero las rutas quedan detrás de
 *   `requireAuth`, como las de dominio. Las pruebas la usan para montar rutas auxiliares protegidas.
 * @param opciones.webRoot - Carpeta con la web compilada que la API sirve (archivos y respaldo a
 *   `index.html`); por defecto, `edward-motos-backend/public`. Si no tiene `index.html`, la API
 *   no sirve la web.
 * @param opciones.corsOrigin - Único origen autorizado a usar `/api` desde un navegador (RNF15); por
 *   defecto, `CORS_ORIGIN`. Sin él no se envía ninguna cabecera CORS.
 * @returns La aplicación Express lista para `listen` o para Supertest.
 */
export function createApp({
    healthChecks = { postgresql: pingPostgres, mongodb: pingMongo },
    logger = defaultLogger,
    extraPublicRoutes,
    extraProtectedRoutes,
    webRoot = DEFAULT_WEB_ROOT,
    corsOrigin = env.CORS_ORIGIN,
}: {
    healthChecks?: HealthChecks;
    logger?: Logger;
    extraPublicRoutes?: (router: Router) => void;
    extraProtectedRoutes?: (router: Router) => void;
    webRoot?: string;
    corsOrigin?: string;
} = {}) {
    const app = express();

    app.set('json replacer', replaceBigIntInJson);
    app.set('query parser', parseQueryString);
    app.use(createRequestLogger(logger));
    // Antes de exigir JSON y de autenticar: las respuestas de error también llevan el permiso y la
    // consulta previa del navegador, que no trae token, no llega a la autenticación
    if (corsOrigin) {
        app.use('/api', ...createCorsMiddleware(corsOrigin));
    }
    app.use('/api', requireJsonContent);
    app.use(express.json({ verify: rejectByteOrderMark }));

    /**
     * Controlador de `GET /api/health`: comprueba las dos bases de datos y responde con el
     * estado de cada una.
     *
     * @param _req - Petición; no se usa.
     * @param res - Respuesta con un `HealthReport`: 200 si ambas funcionan y 503 si alguna falla.
     * @returns Una promesa que se resuelve cuando la respuesta queda enviada.
     */
    async function respondHealth(_req: Request, res: Response): Promise<void> {
        const informe = await checkHealth(healthChecks);
        res.status(informe.estado === 'ok' ? 200 : 503).json(informe);
    }

    app.get('/api/health', respondHealth);

    const v1 = createV1Router();
    extraPublicRoutes?.(v1.publico);
    extraProtectedRoutes?.(v1.protegido);
    app.use('/api/v1', v1.router);

    app.use('/api', respondNotFound);

    const web = createWebStatic(webRoot);
    if (web) {
        app.use(...web);
    }

    app.use(createErrorHandler(logger));

    return app;
}
