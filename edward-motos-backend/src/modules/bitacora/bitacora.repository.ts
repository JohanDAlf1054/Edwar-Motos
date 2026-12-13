import type { AccionBitacora, ModuloBitacora } from '@edwar-motos/shared';
import type { ClientSession } from 'mongoose';
import { Bitacora } from './bitacora.model.js';

/** Datos de un registro de bitácora listo para guardarse; la fecha la pone el modelo. */
export interface NuevoRegistroBitacora {
    modulo: ModuloBitacora;
    registroId: string;
    registroEtiqueta: string;
    registroEtiquetaBusqueda: string;
    usuarioId: number;
    accion: AccionBitacora;
    detalle: string;
    eventoId?: number;
}

/** Registro de bitácora ya guardado, como objeto plano. */
export interface RegistroBitacora extends NuevoRegistroBitacora {
    /** Identificador de MongoDB, como texto. */
    id: string;
    fecha: Date;
}

/** Forma del documento que devuelve una consulta `lean()` de la bitácora. */
interface DocumentoBitacora extends Omit<NuevoRegistroBitacora, 'eventoId'> {
    _id: { toString(): string };
    fecha: Date;
    /** MongoDB puede devolver `null` en un campo opcional que se guardó vacío. */
    eventoId?: number | null | undefined;
}

/**
 * Convierte un documento de la bitácora en el objeto plano que devuelve el módulo.
 *
 * @param documento - Documento leído o creado, con `_id` y `fecha`.
 * @returns El registro, con `id` como texto y sin `eventoId` si el documento no lo tiene.
 */
function toAuditEntry(documento: DocumentoBitacora): RegistroBitacora {
    return {
        id: documento._id.toString(),
        modulo: documento.modulo,
        registroId: documento.registroId,
        registroEtiqueta: documento.registroEtiqueta,
        registroEtiquetaBusqueda: documento.registroEtiquetaBusqueda,
        usuarioId: documento.usuarioId,
        accion: documento.accion,
        detalle: documento.detalle,
        fecha: documento.fecha,
        ...(documento.eventoId === undefined || documento.eventoId === null ? {} : { eventoId: documento.eventoId }),
    };
}

/**
 * Inserta un registro nuevo en la bitácora. Nunca modifica uno existente: el modelo lo rechazaría.
 *
 * @param registro - Datos del registro, ya validados y con el detalle compuesto.
 * @param session - Sesión de la transacción de MongoDB en la que se escribe; sin ella se guarda por sí solo.
 * @returns El registro guardado, con su `id` y su fecha.
 * @throws {Error} Si MongoDB rechaza la escritura; con un `eventoId` repetido, un error de clave
 * duplicada (`code` 11000).
 */
export async function insertAuditEntry(registro: NuevoRegistroBitacora, session?: ClientSession): Promise<RegistroBitacora> {
    const creado = await new Bitacora(registro).save(session ? { session } : undefined);

    return toAuditEntry(creado.toObject());
}

/**
 * Busca el registro que se creó a partir de un evento de la bandeja de salida.
 *
 * @param eventoId - Id del evento pendiente.
 * @returns El registro, o `null` si ningún registro viene de ese evento.
 */
export async function findAuditEntryByEventId(eventoId: number): Promise<RegistroBitacora | null> {
    const documento = await Bitacora.findOne({ eventoId }).lean<DocumentoBitacora>();

    return documento ? toAuditEntry(documento) : null;
}
