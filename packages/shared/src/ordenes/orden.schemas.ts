import { z } from 'zod';
import {
    estadoOrdenSchema,
    estadoProcedimientoSchema,
    type EstadoOrden,
    type EstadoProcedimiento,
    type TipoProcedimiento,
} from '../enums.js';
import { createStrictObjectSchema } from '../comunes/estricto.js';
import { idSchema } from '../comunes/identificador.js';
import { createTextSchema } from '../comunes/texto.js';

const MENSAJE_ENTERO_POSITIVO = 'Debe ser un número entero mayor que 0.';

/**
 * Convierte un texto con separadores de miles («50.000») en número antes de validarlo.
 *
 * @param valor - Valor recibido.
 * @returns El número, `null` si es un texto vacío o el mismo valor si no es texto.
 */
function parseMoneyText(valor: unknown): unknown {
    if (typeof valor !== 'string') {
        return valor;
    }
    const limpio = valor.replace(/[.\s$]/g, '');
    return limpio === '' ? null : Number(limpio);
}

/** Valor en pesos: entero mayor que 0. */
export const valorPesosSchema = z.preprocess(parseMoneyText, z.number(MENSAJE_ENTERO_POSITIVO).int(MENSAJE_ENTERO_POSITIVO).min(1, MENSAJE_ENTERO_POSITIVO).max(1_000_000_000));

/** Valor en pesos opcional: vacío o `null` lo quita. */
export const valorPesosOpcionalSchema = z.preprocess(
    (valor) => (valor === undefined ? null : parseMoneyText(valor)),
    z.number(MENSAJE_ENTERO_POSITIVO).int(MENSAJE_ENTERO_POSITIVO).min(1, MENSAJE_ENTERO_POSITIVO).max(1_000_000_000).nullable(),
);

/** Kilometraje: entero mayor o igual a 0. */
export const kilometrajeSchema = z.preprocess(
    (valor) => (typeof valor === 'string' ? (valor.replace(/[.\s]/g, '') === '' ? undefined : Number(valor.replace(/[.\s]/g, ''))) : valor),
    z.number('Ingresa el kilometraje.').int('El kilometraje debe ser un número entero mayor o igual a 0.').min(0, 'El kilometraje debe ser un número entero mayor o igual a 0.').max(10_000_000),
);

/** Procedimientos solicitados: ids del catálogo y textos libres («Otro»), al menos uno en total. */
const procedimientosSolicitados = {
    procedimientoIds: z.array(idSchema).max(50).default([]),
    otros: z.array(createTextSchema({ min: 3, max: 120 })).max(20).default([]),
};

/**
 * Comprueba que la orden tenga al menos un procedimiento.
 *
 * @param orden - Datos con los procedimientos.
 * @returns `true` si hay al menos uno.
 */
function hasProcedures(orden: { procedimientoIds: number[]; otros: string[] }): boolean {
    return orden.procedimientoIds.length + orden.otros.length > 0;
}

/** Cuerpo del registro de una orden de servicio. */
export const ordenEntradaSchema = createStrictObjectSchema({
    clienteId: idSchema,
    vehiculoId: idSchema,
    kilometraje: kilometrajeSchema,
    tecnicoId: idSchema,
    abonoInicial: valorPesosOpcionalSchema.optional(),
    ...procedimientosSolicitados,
}).refine(hasProcedures, { path: ['procedimientoIds'], error: 'Selecciona al menos un procedimiento.' });
export type OrdenEntrada = z.infer<typeof ordenEntradaSchema>;

/** Cuerpo de la edición de los datos de una orden abierta. */
export const ordenEdicionSchema = createStrictObjectSchema({
    kilometraje: kilometrajeSchema,
    tecnicoId: idSchema,
    abonoInicial: valorPesosOpcionalSchema.optional(),
    ...procedimientosSolicitados,
}).refine(hasProcedures, { path: ['procedimientoIds'], error: 'Selecciona al menos un procedimiento.' });
export type OrdenEdicion = z.infer<typeof ordenEdicionSchema>;

/** Cuerpo del cambio de estado de una orden (sin Cancelada, que tiene su propia ruta). */
export const cambioEstadoOrdenSchema = createStrictObjectSchema({
    estado: z.enum(['RECIBIDA', 'EN_PROCESO', 'LISTA_PARA_ENTREGA', 'FINALIZADA']),
});

/** Cuerpo de la cancelación de una orden. */
export const cancelacionOrdenSchema = createStrictObjectSchema({
    motivo: createTextSchema({ max: 500 }),
});

/** Cuerpo del cambio de estado de un procedimiento. */
export const cambioEstadoProcedimientoSchema = createStrictObjectSchema({ estado: estadoProcedimientoSchema });

/** Cuerpo de un repuesto utilizado. */
export const repuestoEntradaSchema = createStrictObjectSchema({
    nombre: createTextSchema({ max: 120 }),
    cantidad: valorPesosSchema,
    valorUnitario: valorPesosSchema,
});

/** Cuerpo de la mano de obra: `null` la quita. */
export const manoDeObraSchema = createStrictObjectSchema({ valor: valorPesosOpcionalSchema });

/** Cuerpo de un cobro de servicio técnico. */
export const cobroEntradaSchema = createStrictObjectSchema({
    nombre: createTextSchema({ max: 120 }),
    valor: valorPesosSchema,
});

/** Filtro de estados del listado de órdenes: lista separada por comas. */
export const filtroEstadosOrdenSchema = z
    .string()
    .transform((texto) => texto.split(',').filter(Boolean))
    .pipe(z.array(estadoOrdenSchema))
    .optional();

/** Fila del listado de órdenes. */
export interface OrdenResumen {
    id: string;
    numeroOrden: string;
    fechaRecepcion: string;
    estado: EstadoOrden;
    cliente: { id: number; nombre: string; identificacion: string };
    vehiculo: { id: number; placa: string; marca: { id: number; nombre: string }; linea: string };
    tecnicoAsignado: { id: number; nombre: string };
    total: number;
    saldo: number;
    procedimientosPendientes: number;
}

/** Procedimiento de una orden. */
export interface ProcedimientoOrden {
    id: string;
    procedimientoId: number | null;
    tipo: TipoProcedimiento;
    nombre: string;
    estado: EstadoProcedimiento;
}

/** Entrada del historial de cambios de una orden. */
export interface CambioOrden {
    fecha: string;
    tipo: 'ORDEN' | 'PROCEDIMIENTO';
    procedimiento: string | null;
    estadoAnterior: string;
    estadoNuevo: string;
    usuario: string;
    motivo: string | null;
}

/** Detalle completo de una orden. */
export interface OrdenDetalle extends Omit<OrdenResumen, 'cliente' | 'vehiculo' | 'procedimientosPendientes'> {
    cliente: { id: number; nombre: string; identificacion: string; telefonoPrincipal: string; telefonoSecundario: string | null };
    vehiculo: { id: number; placa: string; marca: { id: number; nombre: string }; linea: string; modelo: number; cilindraje: number };
    creadoPor: { id: number; nombre: string };
    fechaFinalizacion: string | null;
    kilometraje: number;
    abonoInicial: number | null;
    manoDeObra: number | null;
    motivoCancelacion: string | null;
    procedimientos: ProcedimientoOrden[];
    repuestosUtilizados: { id: string; nombre: string; cantidad: number; valorUnitario: number }[];
    cobrosServicioTecnico: { id: string; nombre: string; valor: number }[];
    historial: CambioOrden[];
}

/** Procedimiento del catálogo. */
export interface ProcedimientoCatalogo {
    id: number;
    nombre: string;
}

/** Técnico que puede atender órdenes. */
export interface TecnicoResumen {
    id: number;
    nombre: string;
}
