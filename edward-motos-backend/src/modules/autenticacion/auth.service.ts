import { createHash, randomBytes } from 'node:crypto';
import type { InicioSesion } from '@edwar-motos/shared';
import { bigintToNumber } from '../../db/bigint.js';
import { prisma } from '../../db/prisma.js';
import { ApiError } from '../../errors/api-error.js';
import { verifyPassword } from '../usuarios/index.js';
import { signAccessToken } from './token-acceso.js';

/** Duración de una sesión: 12 horas desde el inicio de sesión (RNF06). */
const DURACION_SESION_MS = 12 * 60 * 60 * 1000;

/** Intentos fallidos seguidos que bloquean la cuenta. */
const INTENTOS_MAXIMOS = 5;

/** Minutos que dura el bloqueo de la cuenta tras los intentos fallidos. */
const MINUTOS_BLOQUEO = 15;

const MENSAJE_CREDENCIALES = 'Correo o contraseña incorrectos.';

/** Tokens y datos que el controlador entrega en las cookies. */
export interface SesionEmitida {
    tokenAcceso: string;
    tokenRenovacion: string;
    sesionId: number;
    venceEn: Date;
    requiereCambioContrasena: boolean;
}

/**
 * Calcula el hash SHA-256 en hexadecimal de un token de renovación, que es lo único que se guarda de él.
 *
 * @param token - Token de renovación en claro.
 * @returns Su hash de 64 caracteres.
 */
export function hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

/**
 * Genera un token de renovación aleatorio en base64url.
 *
 * @returns El token en claro.
 */
function generateRefreshToken(): string {
    return randomBytes(32).toString('base64url');
}

/**
 * Crea el error 401 del inicio de sesión con el mensaje indicado.
 *
 * @param mensaje - Texto que verá el usuario.
 * @returns El `ApiError` listo para lanzar.
 */
function createLoginError(mensaje: string): ApiError {
    return new ApiError('NO_AUTENTICADO', mensaje);
}

/**
 * Inicia la sesión de un usuario: comprueba la contraseña, aplica el bloqueo por intentos fallidos y el
 * vencimiento de la contraseña temporal, y crea la fila de la sesión con su token de renovación.
 *
 * @param credenciales - Correo (en minúsculas) y contraseña.
 * @param ahora - Momento actual.
 * @returns Los tokens de la sesión nueva.
 * @throws {ApiError} `NO_AUTENTICADO` si las credenciales no sirven, la cuenta está inactiva o bloqueada, o la
 *   contraseña temporal venció.
 */
export async function startSession({ correo, contrasena }: InicioSesion, ahora: Date = new Date()): Promise<SesionEmitida> {
    const usuario = await prisma.usuario.findUnique({ where: { correo } });
    if (!usuario || usuario.estado !== 'ACTIVO') {
        throw createLoginError(MENSAJE_CREDENCIALES);
    }
    if (usuario.bloqueadoHasta && usuario.bloqueadoHasta > ahora) {
        const minutos = Math.ceil((usuario.bloqueadoHasta.getTime() - ahora.getTime()) / 60000);
        throw createLoginError(`La cuenta está bloqueada por intentos fallidos. Intenta de nuevo en ${minutos} minutos.`);
    }

    const valida = await verifyPassword(usuario.contrasenaHash, contrasena);
    if (!valida) {
        const intentos = usuario.intentosFallidos + 1;
        const bloquear = intentos >= INTENTOS_MAXIMOS;
        await prisma.usuario.update({
            where: { id: usuario.id },
            data: bloquear
                ? { intentosFallidos: 0, bloqueadoHasta: new Date(ahora.getTime() + MINUTOS_BLOQUEO * 60000) }
                : { intentosFallidos: intentos },
        });
        throw createLoginError(MENSAJE_CREDENCIALES);
    }
    if (usuario.requiereCambioContrasena && usuario.contrasenaTemporalVence && usuario.contrasenaTemporalVence <= ahora) {
        throw createLoginError('La contraseña temporal venció. Pide al administrador que la restablezca.');
    }

    const tokenRenovacion = generateRefreshToken();
    const venceEn = new Date(ahora.getTime() + DURACION_SESION_MS);
    const [, sesion] = await prisma.$transaction([
        prisma.usuario.update({ where: { id: usuario.id }, data: { intentosFallidos: 0, bloqueadoHasta: null } }),
        prisma.sesion.create({
            data: { usuarioId: usuario.id, tokenRenovacionHash: hashRefreshToken(tokenRenovacion), venceEn, fechaInicio: ahora },
        }),
    ]);
    const sesionId = bigintToNumber(sesion.id);
    const tokenAcceso = await signAccessToken({ usuarioId: bigintToNumber(usuario.id), sesionId }, ahora);
    return { tokenAcceso, tokenRenovacion, sesionId, venceEn, requiereCambioContrasena: usuario.requiereCambioContrasena };
}

/**
 * Renueva el token de acceso con el token de renovación: lo rota y emite un token de acceso nuevo. Si la
 * sesión venció o el usuario quedó inactivo, la cierra.
 *
 * @param tokenRenovacion - Token de renovación que trae la cookie.
 * @param ahora - Momento actual.
 * @returns Los tokens nuevos de la misma sesión.
 * @throws {ApiError} `NO_AUTENTICADO` si el token no corresponde a una sesión vigente.
 */
export async function renewSession(tokenRenovacion: string, ahora: Date = new Date()): Promise<SesionEmitida> {
    const sesion = await prisma.sesion.findUnique({
        where: { tokenRenovacionHash: hashRefreshToken(tokenRenovacion) },
        include: { usuario: { select: { estado: true, requiereCambioContrasena: true } } },
    });
    if (!sesion || !sesion.activa) {
        throw createLoginError('Tu sesión terminó. Inicia sesión de nuevo.');
    }
    if (sesion.venceEn <= ahora || sesion.usuario.estado !== 'ACTIVO') {
        await prisma.sesion.update({
            where: { id: sesion.id },
            data: { activa: false, fechaCierre: ahora, motivoCierre: sesion.usuario.estado !== 'ACTIVO' ? 'USUARIO_INACTIVADO' : null },
        });
        throw createLoginError('Tu sesión terminó. Inicia sesión de nuevo.');
    }

    const nuevoToken = generateRefreshToken();
    await prisma.sesion.update({
        where: { id: sesion.id },
        data: { tokenRenovacionHash: hashRefreshToken(nuevoToken), ultimaRenovacion: ahora },
    });
    const sesionId = bigintToNumber(sesion.id);
    const tokenAcceso = await signAccessToken({ usuarioId: bigintToNumber(sesion.usuarioId), sesionId }, ahora);
    return {
        tokenAcceso,
        tokenRenovacion: nuevoToken,
        sesionId,
        venceEn: sesion.venceEn,
        requiereCambioContrasena: sesion.usuario.requiereCambioContrasena,
    };
}

/**
 * Cierra la sesión a la que pertenece un token de renovación. No falla si el token no existe.
 *
 * @param tokenRenovacion - Token de renovación de la cookie, si llegó.
 * @param motivo - Motivo del cierre: manual o por inactividad.
 * @returns Una promesa que se resuelve al cerrar la sesión.
 */
export async function endSession(tokenRenovacion: string | undefined, motivo: 'CIERRE_MANUAL' | 'INACTIVIDAD'): Promise<void> {
    if (!tokenRenovacion) {
        return;
    }
    await prisma.sesion.updateMany({
        where: { tokenRenovacionHash: hashRefreshToken(tokenRenovacion), activa: true },
        data: { activa: false, fechaCierre: new Date(), motivoCierre: motivo },
    });
}
