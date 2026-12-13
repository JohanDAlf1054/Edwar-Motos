import { MENSAJE_NO_AUTENTICADO, type PerfilPropio, type TecnicoResumen } from '@edwar-motos/shared';
import { bigintToNumber } from '../../db/bigint.js';
import { prisma } from '../../db/prisma.js';
import { ApiError } from '../../errors/api-error.js';
import { getUserAccess } from '../roles/index.js';
import { hashPassword } from './contrasena.js';
import { findUserProfileById } from './usuario.repository.js';

/**
 * Arma el perfil propio de un usuario autenticado: sus datos, su rol y sus permisos vigentes (`GET /me`).
 *
 * @param usuarioId - Id del usuario autenticado.
 * @returns El usuario, su rol y la lista de claves `MODULO:ACCION` de sus permisos.
 * @throws {ApiError} `NO_AUTENTICADO` (401) si el usuario o su rol no existen.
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

/**
 * Reemplaza la contraseña de un usuario y deja de exigirle el cambio de la temporal.
 *
 * @param usuarioId - Id del usuario autenticado.
 * @param contrasenaNueva - Contraseña nueva, ya validada con las reglas de robustez.
 * @returns Una promesa que se resuelve al guardar.
 */
export async function replaceOwnPassword(usuarioId: number, contrasenaNueva: string): Promise<void> {
    const contrasenaHash = await hashPassword(contrasenaNueva);
    await prisma.usuario.update({
        where: { id: BigInt(usuarioId) },
        data: { contrasenaHash, requiereCambioContrasena: false, contrasenaTemporalVence: null },
    });
}

/**
 * Lista los usuarios activos que pueden quedar asignados como técnicos de una orden.
 *
 * @returns Id y nombre de cada técnico, por nombre.
 */
export async function findActiveTechnicians(): Promise<TecnicoResumen[]> {
    const tecnicos = await prisma.usuario.findMany({
        where: { estado: 'ACTIVO', asignableComoTecnico: true },
        select: { id: true, nombre: true },
        orderBy: { nombre: 'asc' },
    });
    return tecnicos.map((tecnico) => ({ id: bigintToNumber(tecnico.id), nombre: tecnico.nombre }));
}

/**
 * Busca un técnico activo y asignable por su id.
 *
 * @param id - Id del usuario.
 * @returns Id y nombre, o `null` si no existe o no puede atender órdenes.
 */
export async function findTechnicianById(id: number): Promise<TecnicoResumen | null> {
    const tecnico = await prisma.usuario.findFirst({
        where: { id: BigInt(id), estado: 'ACTIVO', asignableComoTecnico: true },
        select: { id: true, nombre: true },
    });
    return tecnico ? { id: bigintToNumber(tecnico.id), nombre: tecnico.nombre } : null;
}

/**
 * Busca el nombre de varios usuarios a la vez.
 *
 * @param ids - Ids de los usuarios.
 * @returns Un mapa de id a nombre.
 */
export async function findUserNames(ids: number[]): Promise<Map<number, string>> {
    const usuarios = await prisma.usuario.findMany({
        where: { id: { in: [...new Set(ids)].map((id) => BigInt(id)) } },
        select: { id: true, nombre: true },
    });
    return new Map(usuarios.map((usuario) => [bigintToNumber(usuario.id), usuario.nombre]));
}
