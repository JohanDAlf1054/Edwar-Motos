// Datos iniciales: sección 8 y Apéndice B del modelo de datos, y Tabla 1 de la ERS.
import { ACCIONES_POR_MODULO_PERMISO, MODULOS_PERMISO } from '@edwar-motos/shared';
import type { AccionPermiso, ModuloPermiso } from '../generated/prisma/enums.js';

export interface DefinicionPermiso {
    modulo: ModuloPermiso;
    accion: AccionPermiso;
}

export interface DefinicionRol {
    nombre: string;
    descripcion: string;
    /** Verdadero si cada ejecución repone los permisos por defecto que le falten. */
    completarSiempre: boolean;
    /** Indica si el permiso está entre los que el rol tiene por defecto. */
    includesPermission: (permiso: DefinicionPermiso) => boolean;
}

const MODULOS_DEL_TECNICO: ReadonlySet<ModuloPermiso> = new Set(['ORDENES_SERVICIO', 'CLIENTES', 'VEHICULOS']);

/**
 * Enumera los permisos del sistema.
 *
 * @returns Una pareja módulo y acción por cada permiso de la Tabla 1 de la ERS, tomados del catálogo de
 *   `@edwar-motos/shared` y en su orden.
 */
export function listPermissions(): DefinicionPermiso[] {
    return MODULOS_PERMISO.flatMap((modulo) =>
        ACCIONES_POR_MODULO_PERMISO[modulo].map((accion) => ({ modulo, accion })),
    );
}

/**
 * Indica si un permiso es del Técnico por defecto: órdenes de servicio, clientes y vehículos,
 * salvo gestionar repuestos utilizados.
 *
 * @param permiso - Pareja módulo y acción.
 * @returns `true` si el Técnico lo tiene por defecto.
 */
export function isTechnicianDefaultPermission(permiso: DefinicionPermiso): boolean {
    return MODULOS_DEL_TECNICO.has(permiso.modulo) && permiso.accion !== 'GESTIONAR_REPUESTOS';
}

/**
 * Indica si un permiso es del Administrador, que los tiene todos (RF33).
 *
 * @returns Siempre `true`.
 */
function isAdministratorPermission(): boolean {
    return true;
}

export const NOMBRE_ROL_ADMINISTRADOR = 'Administrador';

export const ROLES_PREDETERMINADOS: readonly DefinicionRol[] = [
    {
        nombre: NOMBRE_ROL_ADMINISTRADOR,
        descripcion: 'Rol predeterminado con todos los permisos del sistema.',
        completarSiempre: true, // sus permisos no se pueden modificar (RF33)
        includesPermission: isAdministratorPermission,
    },
    {
        nombre: 'Técnico',
        descripcion: 'Rol predeterminado para los usuarios que ejecutan los procedimientos.',
        completarSiempre: false, // sus permisos se pueden modificar (RF33)
        includesPermission: isTechnicianDefaultPermission,
    },
];

/** Las 18 marcas de RF49. Se cargan sin logo: faltan los archivos y el almacenamiento de objetos. */
export const MARCAS_INICIALES: readonly string[] = [
    'Bajaj',
    'Suzuki',
    'AKT',
    'Honda',
    'Yamaha',
    'Hero',
    'TVS',
    'Victory',
    'Vento',
    'Bera',
    'SYM',
    'Fratelli',
    'Royal Enfield',
    'KTM',
    'Kymco',
    'Kawasaki',
    'Ducati',
    'BMW',
];
