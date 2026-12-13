import { bigintToNumber } from '../../db/bigint.js';
import { prisma } from '../../db/prisma.js';

/** Los datos del usuario que expone su propio perfil: solo lo necesario, nunca el hash ni los contadores. */
export interface PerfilUsuarioRegistrado {
    id: number;
    nombre: string;
    correo: string;
    requiereCambioContrasena: boolean;
}

/**
 * Busca los datos de perfil de un usuario por su id, con una consulta por llave primaria que trae solo esas
 * columnas (no lee `contrasenaHash`, `intentosFallidos` ni `bloqueadoHasta`).
 *
 * @param id - Id del usuario (un entero positivo seguro).
 * @returns Los datos del usuario, o `null` si no existe.
 * @throws Si PostgreSQL falla (conexión caída, tiempo agotado).
 */
export async function findUserProfileById(id: number): Promise<PerfilUsuarioRegistrado | null> {
    const usuario = await prisma.usuario.findUnique({
        where: { id: BigInt(id) },
        select: { id: true, nombre: true, correo: true, requiereCambioContrasena: true },
    });
    if (!usuario) {
        return null;
    }
    return {
        id: bigintToNumber(usuario.id),
        nombre: usuario.nombre,
        correo: usuario.correo,
        requiereCambioContrasena: usuario.requiereCambioContrasena,
    };
}
