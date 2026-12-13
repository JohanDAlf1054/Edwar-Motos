import { findSessionById, type SesionRegistrada } from './sesion.repository.js';
import type { IdentidadToken } from './token-acceso.js';

/** Una sesión que respalda a un token: existe, está activa y no ha vencido. */
export type SesionActiva = SesionRegistrada;

/**
 * Busca la sesión que respalda a un token de acceso y comprueba que siga valiendo: que exista, esté activa,
 * no haya vencido (12 horas desde su inicio) y sea del usuario que dice el token. No mira si el usuario está
 * inactivo: ese corte ocurre al rechazar la renovación (Arquitectura 8.1).
 *
 * @param identidad - Usuario y sesión que trae el token ya verificado.
 * @param ahora - Momento con el que se compara el vencimiento de la sesión; por defecto, el actual.
 * @returns La sesión, o `null` si no existe, está cerrada, venció o es de otro usuario.
 * @throws Si PostgreSQL falla: nunca se devuelve `null` por no poder comprobarla.
 */
export async function findActiveSessionForToken(
    identidad: IdentidadToken,
    ahora: Date = new Date(),
): Promise<SesionActiva | null> {
    const sesion = await findSessionById(identidad.sesionId);

    if (!sesion || !sesion.activa || sesion.venceEn.getTime() <= ahora.getTime()) {
        return null;
    }
    return sesion.usuarioId === identidad.usuarioId ? sesion : null;
}
