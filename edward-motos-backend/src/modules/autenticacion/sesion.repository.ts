import { bigintToNumber } from '../../db/bigint.js';
import { prisma } from '../../db/prisma.js';

/** Los datos de una sesión que la autenticación necesita para decidir si un token sigue valiendo. */
export interface SesionRegistrada {
    id: number;
    usuarioId: number;
    activa: boolean;
    venceEn: Date;
}

/**
 * Busca una sesión por su id, con una consulta por llave primaria. No consulta al usuario.
 *
 * @param id - Id de la sesión (un entero positivo seguro).
 * @returns Los datos de la sesión, o `null` si no existe.
 * @throws Si PostgreSQL falla (conexión caída, tiempo agotado).
 */
export async function findSessionById(id: number): Promise<SesionRegistrada | null> {
    const sesion = await prisma.sesion.findUnique({
        where: { id: BigInt(id) },
        select: { id: true, usuarioId: true, activa: true, venceEn: true },
    });
    if (!sesion) {
        return null;
    }
    return {
        id: bigintToNumber(sesion.id),
        usuarioId: bigintToNumber(sesion.usuarioId),
        activa: sesion.activa,
        venceEn: sesion.venceEn,
    };
}
