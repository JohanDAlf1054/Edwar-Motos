import {
    normalizeSearchText,
    type EstadoOrden,
    type EstadoProcedimiento,
    type OrdenDetalle,
    type OrdenEdicion,
    type OrdenEntrada,
    type OrdenResumen,
    type PaginaListado,
    type PaginaSolicitada,
} from '@edwar-motos/shared';
import mongoose from 'mongoose';
import { bigintToNumber } from '../../db/bigint.js';
import { prisma } from '../../db/prisma.js';
import { ApiError } from '../../errors/api-error.js';
import { getActiveClient } from '../clientes/index.js';
import { findTechnicianById, findUserNames } from '../usuarios/index.js';
import { getVehicle } from '../vehiculos/index.js';
import { Contador } from './contador.model.js';
import { OrdenServicio, type OrdenServicioDoc } from './orden-servicio.model.js';

type DocumentoOrden = InstanceType<typeof OrdenServicio>;

/** Filtros del listado de órdenes. */
export interface ConsultaOrdenes extends PaginaSolicitada {
    busqueda?: string;
    estados?: EstadoOrden[];
    clienteId?: number;
    vehiculoId?: number;
    marcaId?: number;
    tecnicoId?: number;
    desde?: string;
    hasta?: string;
}

const ESTADOS_CON_VALORES: readonly string[] = ['EN_PROCESO', 'LISTA_PARA_ENTREGA'];

/**
 * Escapa un texto para usarlo literal dentro de una expresión regular.
 *
 * @param texto - Texto del usuario.
 * @returns El texto con los metacaracteres escapados.
 */
function escapeRegex(texto: string): string {
    return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Calcula el año de una fecha en la zona horaria de Colombia, que decide la numeración.
 *
 * @param fecha - Fecha en UTC.
 * @returns El año en `America/Bogota`.
 */
function getBogotaYear(fecha: Date): number {
    return Number(new Intl.DateTimeFormat('en', { timeZone: 'America/Bogota', year: 'numeric' }).format(fecha));
}

/**
 * Recalcula el total y el saldo de una orden a partir de sus repuestos, mano de obra, cobros y abono.
 *
 * @param orden - Documento de la orden.
 */
function recalculateTotals(orden: DocumentoOrden): void {
    const repuestos = orden.repuestosUtilizados.reduce((suma, repuesto) => suma + repuesto.cantidad * repuesto.valorUnitario, 0);
    const cobros = orden.cobrosServicioTecnico.reduce((suma, cobro) => suma + cobro.valor, 0);
    orden.total = repuestos + (orden.manoDeObra ?? 0) + cobros;
    orden.saldo = orden.total - (orden.abonoInicial ?? 0);
}

/**
 * Convierte un documento (o un objeto plano) de orden en la fila del listado.
 *
 * @param orden - Orden de MongoDB.
 * @returns La fila para la respuesta.
 */
function toOrderSummary(orden: OrdenServicioDoc & { _id: unknown }): OrdenResumen {
    return {
        id: String(orden._id),
        numeroOrden: orden.numeroOrden,
        fechaRecepcion: orden.fechaRecepcion.toISOString(),
        estado: orden.estado,
        cliente: { id: orden.cliente.id, nombre: orden.cliente.nombre, identificacion: orden.cliente.identificacion },
        vehiculo: {
            id: orden.vehiculo.id,
            placa: orden.vehiculo.placa,
            marca: { id: orden.vehiculo.marca?.id ?? 0, nombre: orden.vehiculo.marca?.nombre ?? '' },
            linea: orden.vehiculo.linea,
        },
        tecnicoAsignado: { id: orden.tecnicoAsignado.id, nombre: orden.tecnicoAsignado.nombre },
        total: orden.total,
        saldo: orden.saldo,
        procedimientosPendientes: orden.procedimientos.filter((procedimiento) => procedimiento.estado !== 'FINALIZADO').length,
    };
}

/**
 * Convierte un documento de orden en su detalle completo.
 *
 * @param orden - Documento de la orden.
 * @returns El detalle para la respuesta, con el historial del más reciente al más antiguo.
 */
function toOrderDetail(orden: DocumentoOrden): OrdenDetalle {
    const { procedimientosPendientes: _omitido, ...resumen } = toOrderSummary(orden);
    return {
        ...resumen,
        cliente: {
            id: orden.cliente.id,
            nombre: orden.cliente.nombre,
            identificacion: orden.cliente.identificacion,
            telefonoPrincipal: orden.cliente.telefonoPrincipal,
            telefonoSecundario: orden.cliente.telefonoSecundario ?? null,
        },
        vehiculo: {
            id: orden.vehiculo.id,
            placa: orden.vehiculo.placa,
            marca: { id: orden.vehiculo.marca?.id ?? 0, nombre: orden.vehiculo.marca?.nombre ?? '' },
            linea: orden.vehiculo.linea,
            modelo: orden.vehiculo.modelo,
            cilindraje: orden.vehiculo.cilindraje,
        },
        creadoPor: { id: orden.creadoPor.id, nombre: orden.creadoPor.nombre },
        fechaFinalizacion: orden.fechaFinalizacion?.toISOString() ?? null,
        kilometraje: orden.kilometraje,
        abonoInicial: orden.abonoInicial ?? null,
        manoDeObra: orden.manoDeObra ?? null,
        motivoCancelacion: orden.motivoCancelacion ?? null,
        procedimientos: orden.procedimientos.map((procedimiento) => ({
            id: String(procedimiento._id),
            procedimientoId: procedimiento.procedimientoId ?? null,
            tipo: procedimiento.tipo,
            nombre: procedimiento.nombre,
            estado: procedimiento.estado,
        })),
        repuestosUtilizados: orden.repuestosUtilizados.map((repuesto) => ({
            id: String(repuesto._id),
            nombre: repuesto.nombre,
            cantidad: repuesto.cantidad,
            valorUnitario: repuesto.valorUnitario,
        })),
        cobrosServicioTecnico: orden.cobrosServicioTecnico.map((cobro) => ({ id: String(cobro._id), nombre: cobro.nombre, valor: cobro.valor })),
        historial: [...orden.historial]
            .sort((a, b) => b.fecha.getTime() - a.fecha.getTime())
            .map((cambio) => ({
                fecha: cambio.fecha.toISOString(),
                tipo: cambio.tipo as 'ORDEN' | 'PROCEDIMIENTO',
                procedimiento: cambio.procedimiento ?? null,
                estadoAnterior: cambio.estadoAnterior,
                estadoNuevo: cambio.estadoNuevo,
                usuario: cambio.usuario.nombre,
                motivo: cambio.motivo ?? null,
            })),
    };
}

/**
 * Lista las órdenes con búsqueda parcial (número, cliente o placa) y filtros, de la más reciente a la más antigua.
 *
 * @param consulta - Página, tamaño, búsqueda y filtros.
 * @returns La página de órdenes.
 */
export async function listOrders(consulta: ConsultaOrdenes): Promise<PaginaListado<OrdenResumen>> {
    const filtro: Record<string, unknown> = {};
    if (consulta.busqueda) {
        const texto = escapeRegex(consulta.busqueda.trim());
        const normalizado = escapeRegex(normalizeSearchText(consulta.busqueda));
        filtro.$or = [
            { numeroOrden: mongoose.trusted({ $regex: texto, $options: 'i' }) },
            { 'cliente.nombreBusqueda': mongoose.trusted({ $regex: normalizado }) },
            { 'cliente.identificacion': mongoose.trusted({ $regex: texto }) },
            { 'vehiculo.placa': mongoose.trusted({ $regex: texto.toUpperCase().replace(/[\s-]/g, '') }) },
        ];
    }
    if (consulta.estados?.length) filtro.estado = mongoose.trusted({ $in: consulta.estados });
    if (consulta.clienteId) filtro['cliente.id'] = consulta.clienteId;
    if (consulta.vehiculoId) filtro['vehiculo.id'] = consulta.vehiculoId;
    if (consulta.marcaId) filtro['vehiculo.marca.id'] = consulta.marcaId;
    if (consulta.tecnicoId) filtro['tecnicoAsignado.id'] = consulta.tecnicoId;
    if (consulta.desde || consulta.hasta) {
        filtro.fechaRecepcion = mongoose.trusted({
            ...(consulta.desde ? { $gte: new Date(`${consulta.desde}T00:00:00-05:00`) } : {}),
            ...(consulta.hasta ? { $lte: new Date(`${consulta.hasta}T23:59:59.999-05:00`) } : {}),
        });
    }
    const seguro = mongoose.trusted(filtro);
    const [registros, total] = await Promise.all([
        OrdenServicio.find(seguro)
            .sort({ fechaRecepcion: -1, _id: -1 })
            .skip((consulta.pagina - 1) * consulta.tamano)
            .limit(consulta.tamano)
            .lean(),
        OrdenServicio.countDocuments(seguro),
    ]);
    return { registros: registros.map((orden) => toOrderSummary(orden as OrdenServicioDoc & { _id: unknown })), total, pagina: consulta.pagina, tamano: consulta.tamano };
}

/**
 * Carga una orden por su número.
 *
 * @param numeroOrden - Número `OS-AAAA-NNNN`.
 * @returns El documento.
 * @throws {ApiError} `NO_ENCONTRADO` si no existe.
 */
async function loadOrder(numeroOrden: string): Promise<DocumentoOrden> {
    const orden = await OrdenServicio.findOne({ numeroOrden });
    if (!orden) {
        throw new ApiError('NO_ENCONTRADO', 'La orden de servicio no existe.');
    }
    return orden;
}

/**
 * Carga una orden abierta por su número.
 *
 * @param numeroOrden - Número de la orden.
 * @returns El documento.
 * @throws {ApiError} `NO_ENCONTRADO` o `CONFLICTO` si está cerrada.
 */
async function loadOpenOrder(numeroOrden: string): Promise<DocumentoOrden> {
    const orden = await loadOrder(numeroOrden);
    if (!orden.abierta) {
        throw new ApiError('CONFLICTO', 'La orden está cerrada: no admite cambios.');
    }
    return orden;
}

/**
 * Carga una orden en la que ya se pueden registrar valores (En proceso o Lista para entrega).
 *
 * @param numeroOrden - Número de la orden.
 * @returns El documento.
 * @throws {ApiError} `NO_ENCONTRADO` o `CONFLICTO`.
 */
async function loadOrderForValues(numeroOrden: string): Promise<DocumentoOrden> {
    const orden = await loadOpenOrder(numeroOrden);
    if (!ESTADOS_CON_VALORES.includes(orden.estado)) {
        throw new ApiError('CONFLICTO', 'Los valores se registran cuando la orden está En proceso o Lista para entrega.');
    }
    return orden;
}

/**
 * Busca el detalle de una orden.
 *
 * @param numeroOrden - Número de la orden.
 * @returns El detalle.
 * @throws {ApiError} `NO_ENCONTRADO`.
 */
export async function getOrder(numeroOrden: string): Promise<OrdenDetalle> {
    return toOrderDetail(await loadOrder(numeroOrden));
}

/**
 * Arma la lista de procedimientos solicitados: los del catálogo (activos) y los de texto libre.
 *
 * @param datos - Ids del catálogo y textos libres.
 * @returns Los procedimientos, sin realizar.
 * @throws {ApiError} `VALIDACION` si algún id del catálogo no existe o está inactivo.
 */
async function buildRequestedProcedures(datos: { procedimientoIds: number[]; otros: string[] }) {
    const ids = [...new Set(datos.procedimientoIds)];
    const catalogo = await prisma.procedimiento.findMany({ where: { id: { in: ids.map((id) => BigInt(id)) }, estado: 'ACTIVO' } });
    if (catalogo.length !== ids.length) {
        throw new ApiError('VALIDACION', 'Revisa los datos.', [{ campo: 'procedimientoIds', mensaje: 'Algún procedimiento ya no está disponible.' }]);
    }
    return [
        ...catalogo.map((procedimiento) => ({
            procedimientoId: bigintToNumber(procedimiento.id),
            tipo: 'CATALOGO' as const,
            nombre: procedimiento.nombre,
            estado: 'SIN_REALIZAR' as const,
        })),
        ...datos.otros.map((nombre) => ({ tipo: 'OTRO' as const, nombre, estado: 'SIN_REALIZAR' as const })),
    ];
}

/**
 * Busca el técnico de una orden.
 *
 * @param tecnicoId - Id del usuario.
 * @returns Id y nombre.
 * @throws {ApiError} `VALIDACION` sobre `tecnicoId` si no puede atender órdenes.
 */
async function getTechnician(tecnicoId: number) {
    const tecnico = await findTechnicianById(tecnicoId);
    if (!tecnico) {
        throw new ApiError('VALIDACION', 'Revisa los datos.', [{ campo: 'tecnicoId', mensaje: 'Selecciona un técnico activo.' }]);
    }
    return tecnico;
}

/**
 * Busca el nombre de un usuario para guardarlo en la orden.
 *
 * @param usuarioId - Id del usuario autenticado.
 * @returns Id y nombre.
 */
async function getUserCopy(usuarioId: number) {
    const nombres = await findUserNames([usuarioId]);
    return { id: usuarioId, nombre: nombres.get(usuarioId) ?? 'Usuario' };
}

/**
 * Indica si un error es la violación del índice de una sola orden abierta por vehículo.
 *
 * @param error - Error de MongoDB.
 * @returns `true` si es ese índice.
 */
function isOpenOrderConflict(error: unknown): boolean {
    const candidato = error as { code?: number; keyPattern?: Record<string, unknown> } | null;
    return candidato?.code === 11000 && candidato.keyPattern !== undefined && 'vehiculo.id' in candidato.keyPattern;
}

/**
 * Registra una orden de servicio: valida cliente, vehículo, técnico y procedimientos, y asigna el número
 * `OS-AAAA-NNNN` sin huecos en la misma transacción que la inserción.
 *
 * @param datos - Datos validados.
 * @param usuarioId - Usuario que registra.
 * @returns El detalle de la orden creada.
 * @throws {ApiError} `VALIDACION` o `CONFLICTO` si el vehículo tiene una orden abierta.
 */
export async function createOrder(datos: OrdenEntrada, usuarioId: number): Promise<OrdenDetalle> {
    const [cliente, vehiculo, tecnico, creadoPor, procedimientos] = await Promise.all([
        getActiveClient(datos.clienteId),
        getVehicle(datos.vehiculoId),
        getTechnician(datos.tecnicoId),
        getUserCopy(usuarioId),
        buildRequestedProcedures(datos),
    ]);
    if (vehiculo.cliente.id !== cliente.id) {
        throw new ApiError('VALIDACION', 'Revisa los datos.', [{ campo: 'vehiculoId', mensaje: 'El vehículo no es de este cliente.' }]);
    }
    if (vehiculo.ordenAbierta) {
        throw new ApiError('CONFLICTO', `Este vehículo tiene una orden abierta (${vehiculo.ordenAbierta}). Debe finalizarse o cancelarse antes de registrar otra.`);
    }

    const ahora = new Date();
    const anio = getBogotaYear(ahora);
    let creada: DocumentoOrden | undefined;
    try {
        await mongoose.connection.transaction(async (session) => {
            const contador = await Contador.findOneAndUpdate(
                { _id: `OS-${anio}` },
                { $inc: { ultimo: 1 } },
                { upsert: true, returnDocument: 'after', session },
            );
            const orden = new OrdenServicio({
                numeroOrden: `OS-${anio}-${String(contador.ultimo).padStart(4, '0')}`,
                cliente: {
                    id: cliente.id,
                    nombre: cliente.nombre,
                    nombreBusqueda: normalizeSearchText(cliente.nombre),
                    identificacion: cliente.identificacion,
                    telefonoPrincipal: cliente.telefonoPrincipal,
                    ...(cliente.telefonoSecundario ? { telefonoSecundario: cliente.telefonoSecundario } : {}),
                },
                vehiculo: {
                    id: vehiculo.id,
                    placa: vehiculo.placa,
                    marca: vehiculo.marca,
                    linea: vehiculo.linea,
                    modelo: vehiculo.modelo,
                    cilindraje: vehiculo.cilindraje,
                },
                tecnicoAsignado: tecnico,
                creadoPor,
                fechaRecepcion: ahora,
                estado: 'RECIBIDA',
                kilometraje: datos.kilometraje,
                ...(datos.abonoInicial ? { abonoInicial: datos.abonoInicial } : {}),
                total: 0,
                saldo: -(datos.abonoInicial ?? 0),
                procedimientos,
            });
            await orden.save({ session });
            creada = orden;
        });
    } catch (error) {
        if (isOpenOrderConflict(error)) {
            throw new ApiError('CONFLICTO', 'Este vehículo ya tiene una orden abierta.');
        }
        throw error;
    }
    return toOrderDetail(creada as DocumentoOrden);
}

/**
 * Edita los datos de una orden abierta: kilometraje, abono, técnico y procedimientos. Conserva el estado de los
 * procedimientos que siguen en la lista.
 *
 * @param numeroOrden - Número de la orden.
 * @param datos - Datos validados.
 * @returns El detalle actualizado.
 * @throws {ApiError} `NO_ENCONTRADO`, `CONFLICTO` o `VALIDACION`.
 */
export async function updateOrder(numeroOrden: string, datos: OrdenEdicion): Promise<OrdenDetalle> {
    const orden = await loadOpenOrder(numeroOrden);
    const [tecnico, nuevos] = await Promise.all([getTechnician(datos.tecnicoId), buildRequestedProcedures(datos)]);
    const anteriores = orden.procedimientos.map((procedimiento) => ({
        procedimientoId: procedimiento.procedimientoId,
        tipo: procedimiento.tipo,
        nombre: procedimiento.nombre,
        estado: procedimiento.estado,
    }));
    orden.procedimientos = nuevos.map((nuevo) => {
        const previo = anteriores.find((anterior) =>
            nuevo.tipo === 'CATALOGO' ? anterior.procedimientoId === nuevo.procedimientoId : anterior.tipo === 'OTRO' && anterior.nombre === nuevo.nombre,
        );
        return { ...nuevo, estado: previo?.estado ?? 'SIN_REALIZAR' };
    }) as typeof orden.procedimientos;
    orden.kilometraje = datos.kilometraje;
    orden.abonoInicial = datos.abonoInicial ?? undefined;
    orden.tecnicoAsignado = tecnico as typeof orden.tecnicoAsignado;
    recalculateTotals(orden);
    await orden.save();
    return toOrderDetail(orden);
}

/**
 * Cambia el estado de una orden abierta. Para finalizar, todos los procedimientos deben estar finalizados.
 *
 * @param numeroOrden - Número de la orden.
 * @param estado - Estado nuevo (no Cancelada).
 * @param usuarioId - Usuario que hace el cambio.
 * @returns El detalle actualizado.
 * @throws {ApiError} `NO_ENCONTRADO` o `CONFLICTO`.
 */
export async function changeOrderStatus(numeroOrden: string, estado: EstadoOrden, usuarioId: number): Promise<OrdenDetalle> {
    const orden = await loadOpenOrder(numeroOrden);
    if (orden.estado === estado) {
        return toOrderDetail(orden);
    }
    if (estado === 'FINALIZADA') {
        const pendientes = orden.procedimientos.filter((procedimiento) => procedimiento.estado !== 'FINALIZADO');
        if (pendientes.length > 0) {
            throw new ApiError('CONFLICTO', `No puedes finalizar la orden: tiene ${pendientes.length} procedimiento${pendientes.length === 1 ? '' : 's'} sin finalizar.`);
        }
        orden.fechaFinalizacion = new Date();
    }
    orden.historial.push({ tipo: 'ORDEN', estadoAnterior: orden.estado, estadoNuevo: estado, usuario: await getUserCopy(usuarioId), fecha: new Date() });
    orden.estado = estado;
    await orden.save();
    return toOrderDetail(orden);
}

/**
 * Cancela una orden abierta con su motivo. La cancelación es definitiva.
 *
 * @param numeroOrden - Número de la orden.
 * @param motivo - Motivo de la cancelación.
 * @param usuarioId - Usuario que cancela.
 * @returns El detalle actualizado.
 * @throws {ApiError} `NO_ENCONTRADO` o `CONFLICTO`.
 */
export async function cancelOrder(numeroOrden: string, motivo: string, usuarioId: number): Promise<OrdenDetalle> {
    const orden = await loadOpenOrder(numeroOrden);
    orden.historial.push({ tipo: 'ORDEN', estadoAnterior: orden.estado, estadoNuevo: 'CANCELADA', usuario: await getUserCopy(usuarioId), motivo, fecha: new Date() });
    orden.estado = 'CANCELADA';
    orden.motivoCancelacion = motivo;
    await orden.save();
    return toOrderDetail(orden);
}

/**
 * Cambia el estado de un procedimiento de una orden abierta.
 *
 * @param numeroOrden - Número de la orden.
 * @param procedimientoId - Id del procedimiento dentro de la orden.
 * @param estado - Estado nuevo.
 * @param usuarioId - Usuario que hace el cambio.
 * @returns El detalle actualizado.
 * @throws {ApiError} `NO_ENCONTRADO` o `CONFLICTO`.
 */
export async function changeProcedureStatus(
    numeroOrden: string,
    procedimientoId: string,
    estado: EstadoProcedimiento,
    usuarioId: number,
): Promise<OrdenDetalle> {
    const orden = await loadOpenOrder(numeroOrden);
    const procedimiento = orden.procedimientos.id(procedimientoId);
    if (!procedimiento) {
        throw new ApiError('NO_ENCONTRADO', 'El procedimiento no existe en esta orden.');
    }
    if (procedimiento.estado !== estado) {
        orden.historial.push({
            tipo: 'PROCEDIMIENTO',
            procedimiento: procedimiento.nombre,
            estadoAnterior: procedimiento.estado,
            estadoNuevo: estado,
            usuario: await getUserCopy(usuarioId),
            fecha: new Date(),
        });
        procedimiento.estado = estado;
        await orden.save();
    }
    return toOrderDetail(orden);
}

/** Lista embebida de la orden que se edita con el CRUD genérico de valores. */
type ListaValores = 'repuestosUtilizados' | 'cobrosServicioTecnico';

/**
 * Agrega, edita o elimina un elemento de los repuestos o los cobros de una orden y recalcula los totales.
 *
 * @param numeroOrden - Número de la orden.
 * @param lista - Lista que se modifica.
 * @param itemId - Id del elemento a editar o eliminar; `undefined` para agregar.
 * @param datos - Datos nuevos; `null` para eliminar.
 * @returns El detalle actualizado.
 * @throws {ApiError} `NO_ENCONTRADO` o `CONFLICTO`.
 */
export async function changeOrderValues(
    numeroOrden: string,
    lista: ListaValores,
    itemId: string | undefined,
    datos: Record<string, unknown> | null,
): Promise<OrdenDetalle> {
    const orden = await loadOrderForValues(numeroOrden);
    const arreglo = orden[lista] as unknown as mongoose.Types.DocumentArray<Record<string, unknown>>;
    if (itemId === undefined) {
        arreglo.push(datos as Record<string, unknown>);
    } else {
        const elemento = arreglo.id(itemId);
        if (!elemento) {
            throw new ApiError('NO_ENCONTRADO', 'El elemento no existe en esta orden.');
        }
        if (datos === null) {
            elemento.deleteOne();
        } else {
            elemento.set(datos);
        }
    }
    recalculateTotals(orden);
    await orden.save();
    return toOrderDetail(orden);
}

/**
 * Fija o quita la mano de obra de una orden y recalcula los totales.
 *
 * @param numeroOrden - Número de la orden.
 * @param valor - Valor en pesos, o `null` para quitarla.
 * @returns El detalle actualizado.
 * @throws {ApiError} `NO_ENCONTRADO` o `CONFLICTO`.
 */
export async function setLaborCost(numeroOrden: string, valor: number | null): Promise<OrdenDetalle> {
    const orden = await loadOrderForValues(numeroOrden);
    orden.manoDeObra = valor ?? undefined;
    recalculateTotals(orden);
    await orden.save();
    return toOrderDetail(orden);
}
