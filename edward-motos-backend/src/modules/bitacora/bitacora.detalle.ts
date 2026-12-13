import type { CampoRolEditado, EntradaBitacora, EstadoOrden, EstadoProcedimiento } from '@edwar-motos/shared';

/**
 * Nombre en español de cada estado de una orden tal como queda escrito en la bitácora. El registro es
 * histórico y debe leerse igual aunque la interfaz cambie un rótulo, por eso la tabla es propia del módulo.
 */
export const ROTULOS_ESTADO_ORDEN: Readonly<Record<EstadoOrden, string>> = Object.freeze({
    RECIBIDA: 'Recibida',
    EN_PROCESO: 'En proceso',
    LISTA_PARA_ENTREGA: 'Lista para entrega',
    FINALIZADA: 'Finalizada',
    CANCELADA: 'Cancelada',
});

/** Nombre en español de cada estado de un procedimiento tal como queda escrito en la bitácora. */
export const ROTULOS_ESTADO_PROCEDIMIENTO: Readonly<Record<EstadoProcedimiento, string>> = Object.freeze({
    SIN_REALIZAR: 'Sin realizar',
    EN_PROCESO: 'En proceso',
    FINALIZADO: 'Finalizado',
});

/** Nombre en español de cada campo de un rol cuya edición queda en la bitácora. */
const ROTULOS_CAMPO_ROL: Readonly<Record<CampoRolEditado, string>> = Object.freeze({
    NOMBRE: 'nombre',
    DESCRIPCION: 'descripción',
    PERMISOS: 'permisos',
});

/**
 * Compone el texto legible del detalle de un registro de bitácora a partir de los datos
 * estructurados de su acción. Es la única fuente del detalle: quien registra no escribe texto libre.
 *
 * @param entrada - Entrada ya validada con `entradaBitacoraSchema`.
 * @returns El detalle en español, de menos de 2000 caracteres con los textos libres en su máximo.
 */
export function buildAuditDetail(entrada: EntradaBitacora): string {
    switch (entrada.accion) {
        case 'CAMBIO_ESTADO':
            return `Estado de la orden: de ${ROTULOS_ESTADO_ORDEN[entrada.estadoAnterior]} a ${ROTULOS_ESTADO_ORDEN[entrada.estadoNuevo]}.`;
        case 'CAMBIO_ESTADO_PROCEDIMIENTO':
            return `Procedimiento «${entrada.procedimiento}»: de ${ROTULOS_ESTADO_PROCEDIMIENTO[entrada.estadoAnterior]} a ${ROTULOS_ESTADO_PROCEDIMIENTO[entrada.estadoNuevo]}.`;
        case 'CREACION':
            return 'Rol creado.';
        case 'EDICION':
            return `Campos modificados: ${entrada.camposModificados.map((campo) => ROTULOS_CAMPO_ROL[campo]).join(', ')}.`;
        case 'ELIMINACION':
            return 'Rol eliminado.';
        case 'CAMBIO_ROL':
            return `Rol de ${entrada.rolAnterior} a ${entrada.rolNuevo}.`;
        case 'FALLO_ENVIO_CORREO':
            return `No se pudo enviar el correo de recuperación: ${entrada.motivo}`;
    }
}
