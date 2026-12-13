import { CLAVES_PERMISO, isPermissionDefined, type ClavePermiso } from '@edwar-motos/shared';
import { createPermissionCache, type ValorCargado } from './permisos.cache.js';
import { findRoleWithPermissionsByUserId } from './rol.repository.js';

/** Lo que un usuario puede hacer según su rol vigente: el rol y las claves `MODULO:ACCION` de sus permisos. */
export interface AccesoUsuario {
    /** El rol del usuario; `null` si no hay un usuario con ese id (no ocurre con una sesión válida). */
    rol: { id: number; nombre: string } | null;
    /** Los permisos del rol, en el orden del catálogo. Vacío si el rol no tiene ninguno. */
    permisos: ReadonlySet<ClavePermiso>;
}

const permissionCache = createPermissionCache<AccesoUsuario>();

/**
 * Lee de PostgreSQL el rol y los permisos de un usuario y arma su acceso. Una pareja módulo-acción que el
 * catálogo no tenga (no ocurre con la semilla) se ignora, para que nunca sume permisos que la ERS no define.
 *
 * @param usuarioId - Id del usuario.
 * @returns El acceso y el rol con el que se guarda; sin rol (usuario inexistente), no se guarda.
 * @throws Si PostgreSQL falla.
 */
async function loadUserAccess(usuarioId: number): Promise<ValorCargado<AccesoUsuario>> {
    const rol = await findRoleWithPermissionsByUserId(usuarioId);
    if (!rol) {
        return { valor: { rol: null, permisos: new Set() }, rolId: null };
    }

    const tiene = new Set<string>();
    for (const { modulo, accion } of rol.permisos) {
        if (isPermissionDefined(modulo, accion)) {
            tiene.add(`${modulo}:${accion}`);
        }
    }
    // El orden de CLAVES_PERMISO deja los permisos en el orden de la Tabla 1, sea cual sea el de la consulta
    const permisos = new Set(CLAVES_PERMISO.filter((clave) => tiene.has(clave)));
    return { valor: { rol: { id: rol.id, nombre: rol.nombre }, permisos }, rolId: rol.id };
}

/**
 * Devuelve lo que un usuario puede hacer según su rol vigente (RNF18). Lo sirve de la caché en memoria si la
 * entrada del usuario no ha vencido (60 s) ni se ha invalidado; si no, lo lee de PostgreSQL y lo guarda. Es
 * la única fuente de permisos de `requirePermission` y de `GET /api/v1/me`, para que nunca discrepen. Devuelve
 * una copia: modificar el resultado no cambia lo que ve la siguiente petición.
 *
 * @param usuarioId - Id del usuario autenticado.
 * @returns El rol y los permisos del usuario.
 * @throws Si PostgreSQL falla: nunca se devuelve un acceso vacío por no poder leerlo, y el fallo no se guarda.
 */
export async function getUserAccess(usuarioId: number): Promise<AccesoUsuario> {
    const guardado = await permissionCache.get(usuarioId, () => loadUserAccess(usuarioId));
    // Una copia por llamada: `ReadonlySet` es solo un tipo, y quien mute el conjunto devuelto (con un cast) no
    // debe poder agregar permisos a todas las peticiones siguientes del usuario
    return { rol: guardado.rol ? { ...guardado.rol } : null, permisos: new Set(guardado.permisos) };
}

/**
 * Descarta lo guardado de un usuario. Se llama después de confirmar la transacción que le cambia el rol
 * (HU-024), nunca antes: si no, una petición concurrente podría volver a guardar el rol anterior.
 *
 * @param usuarioId - Id del usuario cuyo rol cambió.
 */
export function invalidateUserPermissions(usuarioId: number): void {
    permissionCache.invalidateUser(usuarioId);
}

/**
 * Descarta lo guardado de todos los usuarios de un rol. Se llama después de confirmar la transacción que
 * agrega o quita permisos al rol o lo elimina (HU-033 a HU-035), nunca antes.
 *
 * @param rolId - Id del rol cuyos permisos cambiaron.
 */
export function invalidateRolePermissions(rolId: number): void {
    permissionCache.invalidateRole(rolId);
}

/**
 * Descarta lo guardado de todos los usuarios.
 */
export function invalidateAllPermissions(): void {
    permissionCache.invalidateAll();
}

/**
 * Indica cuántos usuarios hay guardados ahora. Solo lo usan las pruebas.
 *
 * @returns La cantidad de entradas de la caché.
 */
export function countCachedUsers(): number {
    return permissionCache.size();
}
