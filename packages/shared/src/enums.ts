import { z } from 'zod';

// Valores de los ENUM que comparten la web y la API. Son los mismos de PostgreSQL (schema.prisma)
// y de MongoDB (modelos de Mongoose): MAYÚSCULAS, con guion bajo y sin tildes.
// Cada ENUM se define con un arreglo `as const` congelado, un esquema de Zod y un tipo, porque la web
// no admite `enum` de TypeScript (`erasableSyntaxOnly`). Los arreglos se congelan para que ningún
// código pueda agregarles valores en ejecución: `ESTADOS_ABIERTOS`, por ejemplo, decide `abierta`.

/** Estado de clientes, vehículos, usuarios, marcas y procedimientos: nunca se eliminan, solo se inactivan. */
export const ESTADOS_REGISTRO = Object.freeze(['ACTIVO', 'INACTIVO'] as const);
export const estadoRegistroSchema = z.enum(ESTADOS_REGISTRO);
export type EstadoRegistro = z.infer<typeof estadoRegistroSchema>;

/** Módulos de la matriz de permisos (Tabla 1 de la ERS). Un permiso se escribe `MODULO:ACCION`. */
export const MODULOS_PERMISO = Object.freeze([
    'ORDENES_SERVICIO',
    'CLIENTES',
    'VEHICULOS',
    'MARCAS',
    'PROCEDIMIENTOS',
    'USUARIOS',
    'ROLES',
    'CONFIGURACION',
    'BITACORA',
] as const);
export const moduloPermisoSchema = z.enum(MODULOS_PERMISO);
export type ModuloPermiso = z.infer<typeof moduloPermisoSchema>;

/** Acciones de la matriz de permisos (Tabla 1 de la ERS). */
export const ACCIONES_PERMISO = Object.freeze([
    'VER',
    'CREAR',
    'EDITAR',
    'INACTIVAR',
    'ELIMINAR',
    'CAMBIAR_ESTADO',
    'CANCELAR',
    'GESTIONAR_REPUESTOS',
    'TRANSFERIR',
    'RESTABLECER_CONTRASENA',
] as const);
export const accionPermisoSchema = z.enum(ACCIONES_PERMISO);
export type AccionPermiso = z.infer<typeof accionPermisoSchema>;

/**
 * Catálogo de permisos del sistema: las acciones que admite cada módulo, en el orden de la Tabla 1 de la
 * ERS (sección 3.3). Son 34 permisos y la lista es fija: no se crean permisos desde la aplicación. Es la
 * fuente única de la semilla, de la comprobación al montar una ruta (`requirePermission`) y de la web.
 */
export const ACCIONES_POR_MODULO_PERMISO = Object.freeze({
    ORDENES_SERVICIO: Object.freeze(['VER', 'CREAR', 'EDITAR', 'CAMBIAR_ESTADO', 'CANCELAR', 'GESTIONAR_REPUESTOS'] as const),
    CLIENTES: Object.freeze(['VER', 'CREAR', 'EDITAR', 'INACTIVAR'] as const),
    VEHICULOS: Object.freeze(['VER', 'CREAR', 'EDITAR', 'TRANSFERIR'] as const),
    MARCAS: Object.freeze(['VER', 'CREAR', 'EDITAR', 'INACTIVAR'] as const),
    PROCEDIMIENTOS: Object.freeze(['VER', 'CREAR', 'EDITAR', 'INACTIVAR'] as const),
    USUARIOS: Object.freeze(['VER', 'CREAR', 'EDITAR', 'INACTIVAR', 'RESTABLECER_CONTRASENA'] as const),
    ROLES: Object.freeze(['VER', 'CREAR', 'EDITAR', 'ELIMINAR'] as const),
    CONFIGURACION: Object.freeze(['VER', 'EDITAR'] as const),
    BITACORA: Object.freeze(['VER'] as const),
} satisfies Record<ModuloPermiso, readonly AccionPermiso[]>);

/** Las acciones que admite un módulo concreto, según el catálogo (`AccionPermisoDe<'BITACORA'>` es `'VER'`). */
export type AccionPermisoDe<M extends ModuloPermiso> = (typeof ACCIONES_POR_MODULO_PERMISO)[M][number];

/** Clave de un permiso, `MODULO:ACCION`, solo de las 34 parejas del catálogo (`'CLIENTES:VER'`). */
export type ClavePermiso = {
    [M in ModuloPermiso]: `${M}:${AccionPermisoDe<M>}`;
}[ModuloPermiso];

/** Las 34 claves de permiso, en el orden del catálogo. */
export const CLAVES_PERMISO = Object.freeze(
    MODULOS_PERMISO.flatMap((modulo) =>
        ACCIONES_POR_MODULO_PERMISO[modulo].map((accion) => `${modulo}:${accion}` as ClavePermiso),
    ),
);
export const clavePermisoSchema = z.enum(CLAVES_PERMISO as unknown as readonly [ClavePermiso, ...ClavePermiso[]]);

/**
 * Indica si una pareja módulo-acción es uno de los 34 permisos del catálogo. Solo cuenta lo que el
 * catálogo declara: una clave heredada de `Object.prototype` (`constructor`, `__proto__`) no es un módulo.
 *
 * @param modulo - Módulo a comprobar; cualquier valor.
 * @param accion - Acción a comprobar; cualquier valor.
 * @returns `true` si el catálogo tiene esa acción en ese módulo.
 */
export function isPermissionDefined(modulo: unknown, accion: unknown): boolean {
    if (typeof modulo !== 'string' || typeof accion !== 'string') {
        return false;
    }
    if (!Object.hasOwn(ACCIONES_POR_MODULO_PERMISO, modulo)) {
        return false;
    }
    const acciones: readonly string[] = ACCIONES_POR_MODULO_PERMISO[modulo as ModuloPermiso];
    return acciones.includes(accion);
}

/**
 * Convierte cualquier valor en texto para un mensaje de error, sin lanzar nunca: un objeto sin prototipo
 * (`Object.create(null)`) o con un `toString` que falla haría fallar a `String(valor)` con un `TypeError`
 * y taparía el error que se quería informar.
 *
 * @param valor - Cualquier valor.
 * @returns El valor como texto, o `[valor no imprimible]` si no se puede convertir.
 */
export function describeValue(valor: unknown): string {
    try {
        return String(valor);
    } catch {
        return '[valor no imprimible]';
    }
}

/**
 * Arma la clave `MODULO:ACCION` de un permiso del catálogo.
 *
 * @param modulo - Módulo del permiso.
 * @param accion - Acción del permiso.
 * @returns La clave, por ejemplo `'CLIENTES:VER'`.
 * @throws {RangeError} Si la pareja no es uno de los 34 permisos del catálogo (por ejemplo `BITACORA:CREAR`).
 */
export function buildPermissionKey<M extends ModuloPermiso>(modulo: M, accion: AccionPermisoDe<M>): ClavePermiso {
    if (!isPermissionDefined(modulo, accion)) {
        throw new RangeError(`El permiso ${describeValue(modulo)}:${describeValue(accion)} no existe en el catálogo`);
    }
    return `${modulo}:${accion}` as ClavePermiso;
}

/** Estados de una orden de servicio. Entre los tres abiertos se puede pasar en cualquier dirección. */
export const ESTADOS_ORDEN = Object.freeze(['RECIBIDA', 'EN_PROCESO', 'LISTA_PARA_ENTREGA', 'FINALIZADA', 'CANCELADA'] as const);
export const estadoOrdenSchema = z.enum(ESTADOS_ORDEN);
export type EstadoOrden = z.infer<typeof estadoOrdenSchema>;

/** Estados de una orden que la mantienen abierta; `FINALIZADA` y `CANCELADA` son definitivos. */
export const ESTADOS_ABIERTOS = Object.freeze(['RECIBIDA', 'EN_PROCESO', 'LISTA_PARA_ENTREGA'] as const satisfies readonly EstadoOrden[]);
export const estadoAbiertoSchema = z.enum(ESTADOS_ABIERTOS);
export type EstadoAbierto = z.infer<typeof estadoAbiertoSchema>;

/** Estados de un procedimiento dentro de una orden (RF50). */
export const ESTADOS_PROCEDIMIENTO = Object.freeze(['SIN_REALIZAR', 'EN_PROCESO', 'FINALIZADO'] as const);
export const estadoProcedimientoSchema = z.enum(ESTADOS_PROCEDIMIENTO);
export type EstadoProcedimiento = z.infer<typeof estadoProcedimientoSchema>;

/** Origen de un procedimiento de la orden: del catálogo o escrito a mano («Otro»). */
export const TIPOS_PROCEDIMIENTO = Object.freeze(['CATALOGO', 'OTRO'] as const);
export const tipoProcedimientoSchema = z.enum(TIPOS_PROCEDIMIENTO);
export type TipoProcedimiento = z.infer<typeof tipoProcedimientoSchema>;

/** Momento en que se cargó una evidencia de la orden. */
export const MOMENTOS_EVIDENCIA = Object.freeze(['RECEPCION', 'PROCESO'] as const);
export const momentoEvidenciaSchema = z.enum(MOMENTOS_EVIDENCIA);
export type MomentoEvidencia = z.infer<typeof momentoEvidenciaSchema>;

/** Tipo de archivo de una evidencia. */
export const TIPOS_ARCHIVO = Object.freeze(['FOTO', 'VIDEO'] as const);
export const tipoArchivoSchema = z.enum(TIPOS_ARCHIVO);
export type TipoArchivo = z.infer<typeof tipoArchivoSchema>;

/** Módulos que registran acciones en la bitácora general (RNF16). */
export const MODULOS_BITACORA = Object.freeze(['ORDENES_SERVICIO', 'USUARIOS', 'ROLES'] as const);
export const moduloBitacoraSchema = z.enum(MODULOS_BITACORA);
export type ModuloBitacora = z.infer<typeof moduloBitacoraSchema>;

/** Acciones que quedan en la bitácora general (RNF16). */
export const ACCIONES_BITACORA = Object.freeze([
    'CAMBIO_ESTADO',
    'CAMBIO_ESTADO_PROCEDIMIENTO',
    'CREACION',
    'EDICION',
    'ELIMINACION',
    'CAMBIO_ROL',
    'FALLO_ENVIO_CORREO',
] as const);
export const accionBitacoraSchema = z.enum(ACCIONES_BITACORA);
export type AccionBitacora = z.infer<typeof accionBitacoraSchema>;

/**
 * Acciones que admite cada módulo de la bitácora general (RNF16). Es la única combinación válida de
 * módulo y acción: la API rechaza cualquier otra y la web la usa para ofrecer solo las acciones del
 * módulo elegido (HU-072).
 */
export const ACCIONES_POR_MODULO_BITACORA = Object.freeze({
    ORDENES_SERVICIO: Object.freeze(['CAMBIO_ESTADO', 'CAMBIO_ESTADO_PROCEDIMIENTO'] as const),
    USUARIOS: Object.freeze(['CAMBIO_ROL', 'FALLO_ENVIO_CORREO'] as const),
    ROLES: Object.freeze(['CREACION', 'EDICION', 'ELIMINACION'] as const),
} satisfies Record<ModuloBitacora, readonly AccionBitacora[]>);
