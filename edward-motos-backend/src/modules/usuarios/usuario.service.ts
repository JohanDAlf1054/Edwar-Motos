import { MENSAJE_NO_AUTENTICADO, type PerfilPropio } from '@edwar-motos/shared';
import { ApiError } from '../../errors/api-error.js';
import { getUserAccess } from '../roles/index.js';
import { findUserProfileById } from './usuario.repository.js';

/**
 * Arma el perfil propio de un usuario autenticado: sus datos, su rol y sus permisos vigentes (`GET /me`).
 * Los permisos salen de `getUserAccess`, el mismo origen que usa `requirePermission`, de modo que la lista
 * que ve la web es la que aplica el servidor. Los permisos van en el orden del catálogo.
 *
 * @param usuarioId - Id del usuario autenticado.
 * @returns El usuario, su rol y la lista de claves `MODULO:ACCION` de sus permisos (vacía si el rol no tiene).
 * @throws {ApiError} `NO_AUTENTICADO` (401) si el usuario o su rol no existen (no ocurre con una sesión válida,
 *   porque la base lo impide).
 * @throws Si PostgreSQL falla: responde 500 y no se devuelve ningún dato.
 */
export async function findOwnProfile(usuarioId: number): Promise<PerfilPropio> {
    const [usuario, acceso] = await Promise.all([findUserProfileById(usuarioId), getUserAccess(usuarioId)]);
    if (!usuario || !acceso.rol) {
        throw new ApiError('NO_AUTENTICADO', MENSAJE_NO_AUTENTICADO);
    }
    return {
        usuario,
        rol: { id: acceso.rol.id, nombre: acceso.rol.nombre },
        permisos: [...acceso.permisos],
    };
}
