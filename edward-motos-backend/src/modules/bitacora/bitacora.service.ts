import { entradaBitacoraSchema, normalizeSearchText, type EntradaBitacoraInput } from '@edwar-motos/shared';
import type { ClientSession } from 'mongoose';
import { buildAuditDetail } from './bitacora.detalle.js';
import { findAuditEntryByEventId, insertAuditEntry, type RegistroBitacora } from './bitacora.repository.js';

/** Opciones de `recordAuditEntry`. */
export interface OpcionesRegistroBitacora {
    /**
     * Sesión de la transacción de MongoDB que quien llama ya abrió, para que la orden y su registro se
     * guarden juntos o no se guarde ninguno. Sin ella, el registro se guarda por sí solo. No se combina
     * con `eventoId`.
     */
    session?: ClientSession;
}

/** Código de MongoDB para un error de clave duplicada. */
const CODIGO_CLAVE_DUPLICADA = 11000;

/**
 * Indica si un error es la violación del índice único de `eventoId`.
 *
 * @param error - Valor capturado al insertar.
 * @returns `true` si MongoDB rechazó la inserción por un `eventoId` repetido.
 */
function isDuplicateEventError(error: unknown): boolean {
    const candidato = error as { code?: unknown; keyPattern?: Record<string, unknown> } | null;

    return candidato?.code === CODIGO_CLAVE_DUPLICADA && candidato.keyPattern !== undefined && 'eventoId' in candidato.keyPattern;
}

/**
 * Registra una acción crítica de RNF16 en la bitácora general. Es el único punto de escritura de la
 * bitácora: valida la entrada (módulo y acción coherentes, textos sin datos sensibles, ningún
 * `detalle` ni `fecha` de quien llama), compone el detalle en español, normaliza la etiqueta para la
 * búsqueda y deja que el servidor ponga la fecha.
 *
 * No consulta PostgreSQL: quien llama ya verificó que el usuario y el registro afectado existen. Si la
 * entrada trae `eventoId` (el registro viene de la bandeja de salida), es idempotente: repetirla
 * devuelve el registro ya guardado en lugar de crear otro. `eventoId` y `session` no se combinan: un
 * error de clave duplicada dentro de una transacción de MongoDB la aborta, y la bandeja de salida
 * escribe sin transacción.
 *
 * @param entrada - Datos de la acción; el tipo exige los de su rama de `entradaBitacoraSchema`.
 * @param opciones - Sesión de MongoDB opcional.
 * @returns El registro guardado (o el que ya existía para ese `eventoId`), como objeto plano.
 * @throws {ZodError} Si la entrada no cumple el esquema: es un error del código que llama, no del
 * usuario, y llega al manejador de errores como `ERROR_INTERNO`. Un texto libre con un correo, un
 * hash o un token también la lanza: quien registra una falla (por ejemplo, la del correo de
 * recuperación) pasa un motivo clasificado, no el mensaje crudo de un proveedor, y no deja que este
 * error tape la falla que ya estaba manejando.
 * @throws {Error} Si la entrada trae `eventoId` y `opciones` trae `session`, o si MongoDB rechaza la escritura.
 */
export async function recordAuditEntry(
    entrada: EntradaBitacoraInput,
    opciones: OpcionesRegistroBitacora = {},
): Promise<RegistroBitacora> {
    const datos = entradaBitacoraSchema.parse(entrada);
    const { session } = opciones;

    if (datos.eventoId !== undefined && session !== undefined) {
        throw new Error('Un registro con eventoId no se escribe dentro de una transacción de MongoDB.');
    }
    if (datos.eventoId !== undefined) {
        const existente = await findAuditEntryByEventId(datos.eventoId);
        if (existente) {
            return existente;
        }
    }

    const registro = {
        modulo: datos.modulo,
        registroId: datos.registroId,
        registroEtiqueta: datos.registroEtiqueta,
        registroEtiquetaBusqueda: normalizeSearchText(datos.registroEtiqueta),
        usuarioId: datos.usuarioId,
        accion: datos.accion,
        detalle: buildAuditDetail(datos),
        ...(datos.eventoId === undefined ? {} : { eventoId: datos.eventoId }),
    };

    try {
        return await insertAuditEntry(registro, session);
    } catch (error) {
        if (datos.eventoId !== undefined && isDuplicateEventError(error)) {
            // Otra llamada insertó el mismo evento entre la búsqueda y la inserción
            const existente = await findAuditEntryByEventId(datos.eventoId);
            if (existente) {
                return existente;
            }
        }
        throw error;
    }
}
