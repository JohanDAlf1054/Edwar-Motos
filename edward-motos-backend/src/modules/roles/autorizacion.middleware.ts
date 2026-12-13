import {
    MENSAJE_SIN_PERMISO,
    buildPermissionKey,
    describeValue,
    isPermissionDefined,
    type AccionPermisoDe,
    type ClavePermiso,
    type ModuloPermiso,
} from '@edwar-motos/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ApiError } from '../../errors/api-error.js';
import { getAuthenticatedUser } from '../autenticacion/index.js';
import { getUserAccess } from './rol.service.js';

/**
 * Motivos por los que una ruta protegida no exige un permiso. Lista cerrada: la ERS (3.3) solo exime las
 * acciones de un usuario sobre su propia cuenta. Un motivo nuevo es una decisión que se discute, no un
 * detalle de una ruta.
 */
export const MOTIVOS_SIN_PERMISO = Object.freeze(['CUENTA_PROPIA'] as const);
export type MotivoSinPermiso = (typeof MOTIVOS_SIN_PERMISO)[number];

/** Lo que declara una ruta protegida sobre su autorización: el permiso que exige o por qué no exige ninguno. */
export type MarcaAutorizacion =
    | { tipo: 'PERMISO'; clave: ClavePermiso }
    | { tipo: 'SIN_PERMISO'; motivo: MotivoSinPermiso };

const MARCA_AUTORIZACION = Symbol('autorizacion.marca');

/**
 * Deja en un middleware la marca de lo que declara, que la prueba de arquitectura lee para comprobar que
 * toda ruta protegida declara su permiso (HT-18). La marca no es enumerable.
 *
 * @param middleware - El middleware que se marca.
 * @param marca - Lo que declara.
 * @returns El mismo middleware.
 */
function markAuthorization(middleware: RequestHandler, marca: MarcaAutorizacion): RequestHandler {
    Object.defineProperty(middleware, MARCA_AUTORIZACION, { value: marca });
    return middleware;
}

/**
 * Lee la marca de autorización de un manejador de Express.
 *
 * @param manejador - Cualquier valor, normalmente el manejador de una capa del router.
 * @returns La marca si el manejador viene de `requirePermission` o de `allowWithoutPermission`; si no,
 *   `undefined`.
 */
export function getAuthorizationMark(manejador: unknown): MarcaAutorizacion | undefined {
    if (typeof manejador !== 'function') {
        return undefined;
    }
    return (manejador as unknown as Record<symbol, MarcaAutorizacion | undefined>)[MARCA_AUTORIZACION];
}

/**
 * Crea el middleware que exige a la ruta el permiso `MODULO:ACCION` (RNF18, HT-18). Va después de
 * `requireAuth` y antes de `validateRequest`: lee el rol vigente del usuario (con la caché de permisos) y, si
 * el permiso falta, responde 403 sin ejecutar la operación ni validar la petición. El permiso sale del rol
 * que tiene el servidor, nunca del token ni de la petición. No mira si el usuario está activo: un token
 * vigente de un inactivo conserva sus permisos hasta vencer (Arquitectura 8.1).
 *
 * @param modulo - Módulo del permiso, por ejemplo `CLIENTES`.
 * @param accion - Acción del permiso dentro de ese módulo, por ejemplo `VER`.
 * @returns El middleware, marcado con el permiso que exige.
 * @throws {RangeError} Al llamarla (al montar la ruta) si la pareja no es uno de los 34 permisos de la
 *   Tabla 1 de la ERS, por ejemplo `BITACORA:CREAR`: la ruta no queda registrada.
 */
export function requirePermission<M extends ModuloPermiso>(modulo: M, accion: AccionPermisoDe<M>): RequestHandler {
    if (!isPermissionDefined(modulo, accion)) {
        throw new RangeError(`La ruta exige un permiso que no existe en la Tabla 1 de la ERS: ${describeValue(modulo)}:${describeValue(accion)}`);
    }
    const clave = buildPermissionKey(modulo, accion);

    /**
     * Comprueba el permiso del usuario autenticado y deja pasar la petición si lo tiene.
     *
     * @param _req - Petición de Express; no se usa.
     * @param res - Respuesta de Express, de la que se lee el usuario autenticado.
     * @param next - Continúa con el siguiente middleware si el usuario tiene el permiso.
     * @returns Una promesa que se resuelve al llamar a `next`.
     * @throws {ApiError} `SIN_PERMISO` (403) si el rol vigente del usuario no tiene el permiso.
     * @throws {Error} Si la ruta no pasó por `requireAuth` (error de programación) o si PostgreSQL falla al
     *   leer los permisos: responde 500 y nunca autoriza.
     */
    async function checkPermission(_req: Request, res: Response, next: NextFunction): Promise<void> {
        const { usuarioId } = getAuthenticatedUser(res);
        const acceso = await getUserAccess(usuarioId);
        if (!acceso.permisos.has(clave)) {
            throw new ApiError('SIN_PERMISO', MENSAJE_SIN_PERMISO);
        }
        next();
    }

    return markAuthorization(checkPermission, { tipo: 'PERMISO', clave });
}

/**
 * Declara que una ruta protegida no exige un permiso porque es una acción del usuario sobre su propia cuenta
 * (ERS 3.3), y deja la marca que lo hace visible en la revisión y en la prueba de arquitectura. No comprueba
 * nada: la ruta sigue detrás de `requireAuth`, así que solo la usa un usuario autenticado.
 *
 * @param motivo - Por qué no exige permiso; uno de `MOTIVOS_SIN_PERMISO`.
 * @returns Un middleware que solo llama a `next`, marcado con el motivo.
 * @throws {RangeError} Al llamarla si el motivo no está en la lista cerrada.
 */
export function allowWithoutPermission(motivo: MotivoSinPermiso): RequestHandler {
    if (!MOTIVOS_SIN_PERMISO.includes(motivo)) {
        throw new RangeError(`Motivo no admitido para una ruta sin permiso: ${describeValue(motivo)}`);
    }

    /**
     * Deja pasar la petición.
     *
     * @param _req - Petición de Express; no se usa.
     * @param _res - Respuesta de Express; no se usa.
     * @param next - Continúa con el siguiente middleware.
     */
    function passThrough(_req: Request, _res: Response, next: NextFunction): void {
        next();
    }

    return markAuthorization(passThrough, { tipo: 'SIN_PERMISO', motivo });
}
