import { bigintToNumber } from '../../db/bigint.js';
import { prisma } from '../../db/prisma.js';

/** Un permiso tal como lo guarda PostgreSQL: el módulo y la acción, sin interpretar. */
export interface PermisoRegistrado {
    modulo: string;
    accion: string;
}

/** El rol de un usuario con los permisos que tiene asignados. */
export interface RolConPermisos {
    id: number;
    nombre: string;
    permisos: PermisoRegistrado[];
}

/**
 * Busca el rol de un usuario con sus permisos, en una sola consulta de solo lectura. Encuentra el rol por la
 * relación `Rol.usuarios` de Prisma, de modo que este módulo no lee la tabla `usuario` por sus columnas.
 *
 * @param usuarioId - Id del usuario (un entero positivo seguro).
 * @returns El rol con sus permisos, o `null` si no hay un usuario con ese id.
 * @throws Si PostgreSQL falla (conexión caída, tiempo agotado).
 */
export async function findRoleWithPermissionsByUserId(usuarioId: number): Promise<RolConPermisos | null> {
    const rol = await prisma.rol.findFirst({
        where: { usuarios: { some: { id: BigInt(usuarioId) } } },
        select: {
            id: true,
            nombre: true,
            permisos: { select: { permiso: { select: { modulo: true, accion: true } } } },
        },
    });
    if (!rol) {
        return null;
    }
    return {
        id: bigintToNumber(rol.id),
        nombre: rol.nombre,
        permisos: rol.permisos.map(({ permiso }) => ({ modulo: permiso.modulo, accion: permiso.accion })),
    };
}
