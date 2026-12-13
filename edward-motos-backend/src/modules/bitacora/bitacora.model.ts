import { ACCIONES_BITACORA, MODULOS_BITACORA } from '@edwar-motos/shared';
import { model, Schema } from 'mongoose';

// Bitácora general (RNF16)
const bitacoraSchema = new Schema({
    modulo: { type: String, enum: MODULOS_BITACORA, required: true },
    registroId: { type: String, required: true },
    registroEtiqueta: { type: String, required: true, maxlength: 120 }, // OS-2026-0001, nombre del rol o del usuario
    registroEtiquetaBusqueda: { type: String, required: true },
    usuarioId: { type: Number, required: true },
    accion: { type: String, required: true, enum: ACCIONES_BITACORA },
    detalle: { type: String, required: true, maxlength: 2000 },
    fecha: { type: Date, required: true, default: Date.now },
    eventoId: { type: Number }, // id de evento_pendiente, si viene de PostgreSQL
}, { collection: 'bitacora', versionKey: false });

bitacoraSchema.index({ modulo: 1, registroId: 1, fecha: -1 });
bitacoraSchema.index({ fecha: -1 });
bitacoraSchema.index({ usuarioId: 1, fecha: -1 });
bitacoraSchema.index({ accion: 1, fecha: -1 });
bitacoraSchema.index({ eventoId: 1 }, { unique: true, partialFilterExpression: { eventoId: { $exists: true } } });

/** Mensaje de todo rechazo de una modificación o de un borrado de la bitácora (HT-16, criterio 2). */
const MENSAJE_SOLO_ESCRITURA = 'La bitácora es de solo escritura: sus registros no se modifican ni se eliminan.';

bitacoraSchema.pre(
    ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete'],
    { document: false, query: true },
    /**
     * Rechaza toda actualización, reemplazo o borrado (`Model.updateOne`, `findByIdAndUpdate`,
     * `deleteMany`, `doc.updateOne()`, `doc.deleteOne()`...) antes de enviarlo a MongoDB. Mongoose
     * ejecuta estos hooks también cuando la operación se pide desde un documento.
     *
     * @returns Nunca devuelve.
     * @throws {Error} Siempre.
     */
    function rejectQueryChange() {
        throw new Error(MENSAJE_SOLO_ESCRITURA);
    },
);

bitacoraSchema.pre(
    'save',
    /**
     * Rechaza el guardado de un registro que ya existe: `save()` solo puede insertar uno nuevo.
     *
     * @returns Nada, si el registro es nuevo.
     * @throws {Error} Si el registro ya estaba guardado.
     */
    function rejectSaveOfExistingEntry() {
        if (!this.isNew) {
            throw new Error(MENSAJE_SOLO_ESCRITURA);
        }
    },
);

bitacoraSchema.pre(
    'bulkWrite',
    /**
     * Rechaza completa una operación masiva que incluya algo distinto de inserciones (actualizaciones,
     * reemplazos o borrados). Las inserciones (`insertOne`) se permiten porque la bitácora solo crece.
     *
     * @param operations - Operaciones que recibió `bulkWrite`.
     * @returns Nada, si todas son inserciones.
     * @throws {Error} Si alguna operación no es `insertOne`.
     */
    function rejectNonInsertBulkWrite(operations: unknown) {
        for (const operacion of operations as Array<Record<string, unknown>>) {
            if (!('insertOne' in operacion)) {
                throw new Error(MENSAJE_SOLO_ESCRITURA);
            }
        }
    },
);

bitacoraSchema.pre(
    'aggregate',
    /**
     * Rechaza una agregación que escriba (`$out` o `$merge`), que vaciaría o reemplazaría registros sin
     * pasar por los demás hooks. Las agregaciones de solo lectura (consultas y reportes) se permiten.
     *
     * @returns Nada, si el pipeline solo lee.
     * @throws {Error} Si el pipeline tiene una etapa `$out` o `$merge`.
     */
    function rejectWritingAggregate() {
        const escribe = this.pipeline().some((etapa) => '$out' in etapa || '$merge' in etapa);
        if (escribe) {
            throw new Error(MENSAJE_SOLO_ESCRITURA);
        }
    },
);

export const Bitacora = model('Bitacora', bitacoraSchema);
