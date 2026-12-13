import {
    ESTADOS_ABIERTOS,
    ESTADOS_ORDEN,
    ESTADOS_PROCEDIMIENTO,
    MOMENTOS_EVIDENCIA,
    TIPOS_ARCHIVO,
    TIPOS_PROCEDIMIENTO,
} from '@edwar-motos/shared';
import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';

/** Campos que solo se pueden cambiar con `save()`, para que corra `validateOrderRules`. */
const CAMPOS_PROTEGIDOS = new Set(['estado', 'abierta', 'procedimientos']);
const MAXIMO_EVIDENCIAS = 20;

/**
 * Construye el validador de Mongoose para un entero con un valor mínimo.
 *
 * @param min - Menor valor aceptado.
 * @returns La opción `validate` con la función de validación y su mensaje de error.
 */
function buildMinIntegerValidator(min: number) {
    return {
        /**
         * Indica si el valor es un entero que no baja del mínimo.
         *
         * @param value - Valor del campo.
         * @returns `true` si el valor es válido.
         */
        validator: (value: number) => Number.isInteger(value) && value >= min,
        message: `Debe ser un número entero mayor o igual a ${min}.`,
    };
}

/**
 * Indica si una lista tiene al menos un elemento.
 *
 * @param items - Lista del documento.
 * @returns `true` si la lista existe y no está vacía.
 */
function hasAtLeastOneItem(items: unknown[] | null): boolean {
    return Array.isArray(items) && items.length >= 1;
}

/**
 * Indica si la lista de evidencias respeta el máximo de archivos por orden.
 *
 * @param evidences - Lista de evidencias.
 * @returns `true` si no hay lista o no supera el máximo.
 */
function isWithinEvidenceLimit(evidences: unknown[] | null): boolean {
    return (evidences?.length ?? 0) <= MAXIMO_EVIDENCIAS;
}

// Copias de los datos del día de recepción (referencias extendidas)
const clienteCopia = new Schema({
    id: { type: Number, required: true },
    nombre: { type: String, required: true, maxlength: 120 },
    nombreBusqueda: { type: String, required: true }, // minúsculas y sin tildes
    identificacion: { type: String, required: true, match: /^[0-9]{6,10}$/ },
    telefonoPrincipal: { type: String, required: true, match: /^3[0-9]{9}$/ },
    telefonoSecundario: { type: String, match: /^3[0-9]{9}$/ },
}, { _id: false });

const vehiculoCopia = new Schema({
    id: { type: Number, required: true },
    placa: { type: String, required: true, match: /^[A-Z]{3}[0-9]{2}[A-Z]?$/ }, // se actualiza con RF29
    marca: {
        id: { type: Number, required: true },
        nombre: { type: String, required: true, maxlength: 60 },
    },
    linea: { type: String, required: true, maxlength: 60 },
    modelo: { type: Number, required: true },
    cilindraje: { type: Number, required: true },
}, { _id: false });

const usuarioCopia = new Schema({
    id: { type: Number, required: true },
    nombre: { type: String, required: true, maxlength: 120 },
}, { _id: false });

// Listas embebidas (entidades dependientes del modelo lógico)
const procedimientoOrden = new Schema({
    procedimientoId: { type: Number }, // vacío cuando tipo = 'OTRO'
    tipo: { type: String, enum: TIPOS_PROCEDIMIENTO, required: true },
    nombre: { type: String, required: true, trim: true, maxlength: 120 },
    estado: { type: String, enum: ESTADOS_PROCEDIMIENTO, default: 'SIN_REALIZAR', required: true }, // RF50
});

const evidenciaOrden = new Schema({
    momento: { type: String, enum: MOMENTOS_EVIDENCIA, required: true },
    tipoArchivo: { type: String, enum: TIPOS_ARCHIVO, required: true },
    clave: { type: String, required: true, maxlength: 255 },
    tamanoBytes: { type: Number, required: true },
    fechaCarga: { type: Date, required: true, default: Date.now },
});

const repuestoUtilizado = new Schema({
    nombre: { type: String, required: true, trim: true, maxlength: 120 },
    cantidad: { type: Number, required: true, validate: buildMinIntegerValidator(1) },
    valorUnitario: { type: Number, required: true, validate: buildMinIntegerValidator(1) },
});

const cobroServicioTecnico = new Schema({
    nombre: { type: String, required: true, trim: true, maxlength: 120 },
    valor: { type: Number, required: true, validate: buildMinIntegerValidator(1) },
});

// Historial de cambios de estado de la orden y de sus procedimientos (versión preliminar: vive en la orden)
const cambioOrden = new Schema({
    fecha: { type: Date, required: true, default: Date.now },
    tipo: { type: String, enum: ['ORDEN', 'PROCEDIMIENTO'], required: true },
    procedimiento: { type: String, maxlength: 120 },
    estadoAnterior: { type: String, required: true },
    estadoNuevo: { type: String, required: true },
    usuario: { type: usuarioCopia, required: true },
    motivo: { type: String, maxlength: 500 },
}, { _id: false });

const ordenServicioSchema = new Schema({
    numeroOrden: { type: String, required: true, match: /^OS-[0-9]{4}-[0-9]{4,}$/ },
    cliente: { type: clienteCopia, required: true },
    vehiculo: { type: vehiculoCopia, required: true },
    tecnicoAsignado: { type: usuarioCopia, required: true },
    creadoPor: { type: usuarioCopia, required: true },
    fechaRecepcion: { type: Date, required: true },
    fechaFinalizacion: { type: Date },
    estado: { type: String, enum: ESTADOS_ORDEN, required: true, default: 'RECIBIDA' },
    abierta: { type: Boolean, required: true, default: true }, // la calcula validateOrderRules
    kilometraje: { type: Number, required: true, validate: buildMinIntegerValidator(0) },
    abonoInicial: { type: Number, validate: buildMinIntegerValidator(1) },
    manoDeObra: { type: Number, validate: buildMinIntegerValidator(1) },
    total: { type: Number, required: true, validate: buildMinIntegerValidator(0) },
    saldo: { type: Number, required: true, validate: { validator: Number.isInteger } }, // puede ser negativo
    motivoCancelacion: { type: String, trim: true, maxlength: 500 },
    procedimientos: {
        type: [procedimientoOrden],
        validate: { validator: hasAtLeastOneItem, message: 'Debe tener al menos un procedimiento.' },
    },
    evidencias: {
        type: [evidenciaOrden],
        validate: { validator: isWithinEvidenceLimit, message: 'Máximo 20 archivos por orden.' },
    },
    repuestosUtilizados: { type: [repuestoUtilizado], default: [] },
    cobrosServicioTecnico: { type: [cobroServicioTecnico], default: [] },
    historial: { type: [cambioOrden], default: [] },
}, { collection: 'ordenes_servicio', versionKey: 'version', optimisticConcurrency: true });

export type OrdenServicioDoc = InferSchemaType<typeof ordenServicioSchema>;

/**
 * Guarda `pre('validate')` de la orden de servicio. Calcula `abierta` a partir del estado, exige el
 * motivo al cancelar y al menos 3 caracteres en cada procedimiento «Otro», e impide finalizar con
 * procedimientos sin finalizar (RF06, RF50). Los errores quedan en el `ValidationError` del documento.
 *
 * Tiene en cuenta los documentos cargados con `select`: no recalcula `abierta` si no se cargó el
 * estado, y no deja pasar a Finalizada si no se cargaron los procedimientos.
 *
 * @returns Nada; marca los campos inválidos con `this.invalidate`.
 */
function validateOrderRules(this: HydratedDocument<OrdenServicioDoc>): void {
    if (this.isSelected('estado')) {
        this.abierta = (ESTADOS_ABIERTOS as readonly string[]).includes(this.estado);
    }
    if (this.estado === 'CANCELADA' && !this.motivoCancelacion) {
        this.invalidate('motivoCancelacion', 'El motivo es obligatorio al cancelar.');
    }

    const procedimientos = this.procedimientos ?? [];
    procedimientos.forEach((procedimiento, indice) => {
        // Si falta el nombre, ya lo reporta `required`
        if (procedimiento.tipo === 'OTRO' && procedimiento.nombre != null && procedimiento.nombre.length < 3) {
            this.invalidate(
                `procedimientos.${indice}.nombre`,
                'Cada procedimiento «Otro» debe tener al menos 3 caracteres.',
            );
        }
    });

    // RF06 y RF50: no se finaliza con procedimientos pendientes
    if (this.estado !== 'FINALIZADA') {
        return;
    }
    if (!this.isSelected('procedimientos')) {
        if (this.isModified('estado')) {
            this.invalidate('estado', 'No se puede finalizar la orden sin cargar sus procedimientos.');
        }
    } else if (procedimientos.some((procedimiento) => procedimiento.estado !== 'FINALIZADO')) {
        this.invalidate('estado', 'La orden no se puede finalizar con procedimientos sin finalizar.');
    }
}

/**
 * Comprueba que una actualización por consulta no cambie los campos que solo se pueden modificar
 * con `save()`. Revisa los campos sueltos y los de cualquier operador (`$set`, `$push`, `$rename`...),
 * incluidas sus subrutas.
 *
 * @param update - Documento de actualización que se enviaría a MongoDB.
 * @param upsert - Si la operación puede insertar un documento nuevo.
 * @returns Nada, si la actualización está permitida.
 * @throws {Error} Si es un upsert, si usa un pipeline de agregación, o si toca `estado`,
 *   `abierta` o `procedimientos`.
 */
function assertUpdateKeepsOrderRules(update: unknown, upsert: unknown): void {
    if (upsert) {
        throw new Error('No se permite upsert en órdenes de servicio: las órdenes se crean con save() o create().');
    }
    if (Array.isArray(update)) {
        throw new Error('No se permiten actualizaciones con pipeline en órdenes de servicio.');
    }

    const rutas = Object.entries((update ?? {}) as Record<string, unknown>).flatMap(([clave, valor]) => {
        if (!clave.startsWith('$')) {
            return [clave];
        }
        const campos = Object.entries((valor ?? {}) as Record<string, unknown>);
        // En $rename el valor también es un nombre de campo
        return campos.flatMap(([ruta, destino]) => (clave === '$rename' ? [ruta, String(destino)] : [ruta]));
    });

    const protegida = rutas.find((ruta) => CAMPOS_PROTEGIDOS.has(ruta.split('.')[0] as string));
    if (protegida !== undefined) {
        throw new Error(`El campo «${protegida}» de una orden de servicio solo se puede cambiar con save().`);
    }
}

ordenServicioSchema.pre('validate', validateOrderRules);

ordenServicioSchema.pre(
    ['updateOne', 'updateMany', 'findOneAndUpdate'],
    { document: false, query: true },
    /**
     * Rechaza las actualizaciones por consulta que se saltarían `validateOrderRules`.
     *
     * @returns Nada, si la actualización está permitida.
     * @throws {Error} Los casos de `assertUpdateKeepsOrderRules`.
     */
    function rejectProtectedUpdate() {
        assertUpdateKeepsOrderRules(this.getUpdate(), this.getOptions().upsert);
    },
);

ordenServicioSchema.pre(
    ['replaceOne', 'findOneAndReplace'],
    /**
     * Rechaza el reemplazo de una orden completa, que se saltaría `validateOrderRules`.
     *
     * @returns Nunca devuelve.
     * @throws {Error} Siempre.
     */
    function rejectReplacement() {
        throw new Error('No se permite reemplazar órdenes de servicio: los cambios se hacen con save().');
    },
);

ordenServicioSchema.pre(
    'bulkWrite',
    /**
     * Aplica a cada operación de `bulkWrite` las mismas reglas que a las consultas sueltas.
     * Las inserciones pasan por la validación del documento y no se revisan aquí.
     *
     * @param operations - Operaciones que recibió `bulkWrite`.
     * @returns Nada, si todas las operaciones están permitidas.
     * @throws {Error} Si alguna reemplaza una orden o incumple `assertUpdateKeepsOrderRules`.
     */
    function rejectProtectedBulkWrite(operations: unknown) {
        for (const operacion of operations as Array<Record<string, { update?: unknown; upsert?: boolean }>>) {
            if (operacion.replaceOne) {
                throw new Error('No se permite reemplazar órdenes de servicio: los cambios se hacen con save().');
            }
            const actualizacion = operacion.updateOne ?? operacion.updateMany;
            if (actualizacion) {
                assertUpdateKeepsOrderRules(actualizacion.update, actualizacion.upsert);
            }
        }
    },
);

ordenServicioSchema.index({ numeroOrden: 1 }, { unique: true });
ordenServicioSchema.index(
    { 'vehiculo.id': 1 },
    { unique: true, partialFilterExpression: { abierta: true }, name: 'una_orden_abierta_por_vehiculo' },
);
ordenServicioSchema.index({ estado: 1, fechaRecepcion: -1 });
ordenServicioSchema.index({ fechaRecepcion: -1 });
ordenServicioSchema.index({ 'cliente.id': 1, fechaRecepcion: -1 });
ordenServicioSchema.index({ 'vehiculo.id': 1, fechaRecepcion: -1 });
ordenServicioSchema.index({ 'vehiculo.marca.id': 1, fechaRecepcion: -1 });
ordenServicioSchema.index({ 'tecnicoAsignado.id': 1, estado: 1 });

export const OrdenServicio = model('OrdenServicio', ordenServicioSchema);
