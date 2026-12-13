// Consultas de órdenes que necesitan otros módulos (clientes y vehículos). Solo usan el modelo de MongoDB,
// para no crear un ciclo con el servicio de órdenes, que sí depende de esos módulos.
import mongoose from 'mongoose';
import { OrdenServicio } from './orden-servicio.model.js';

/** Orden abierta, resumida para los bloqueos de inactivar un cliente o transferir un vehículo. */
export interface OrdenAbiertaResumen {
    numeroOrden: string;
    vehiculoId: number;
    clienteId: number;
}

/**
 * Lista las órdenes abiertas de un cliente.
 *
 * @param clienteId - Id del cliente.
 * @returns Número de orden y vehículo de cada orden abierta.
 */
export async function findOpenOrdersByClient(clienteId: number): Promise<OrdenAbiertaResumen[]> {
    const ordenes = await OrdenServicio.find({ 'cliente.id': clienteId, abierta: true }, { numeroOrden: 1, vehiculo: 1, cliente: 1 }).lean();
    return ordenes.map((orden) => ({ numeroOrden: orden.numeroOrden, vehiculoId: orden.vehiculo.id, clienteId: orden.cliente.id }));
}

/**
 * Busca las órdenes abiertas de varios vehículos.
 *
 * @param vehiculoIds - Ids de los vehículos.
 * @returns Un mapa de id del vehículo a número de su orden abierta.
 */
export async function findOpenOrderNumbersByVehicles(vehiculoIds: number[]): Promise<Map<number, string>> {
    if (vehiculoIds.length === 0) {
        return new Map();
    }
    const ordenes = await OrdenServicio.find({ 'vehiculo.id': mongoose.trusted({ $in: vehiculoIds }), abierta: true }, { numeroOrden: 1, vehiculo: 1 }).lean();
    return new Map(ordenes.map((orden) => [orden.vehiculo.id, orden.numeroOrden]));
}

/**
 * Busca el kilometraje de la orden más reciente de varios vehículos.
 *
 * @param vehiculoIds - Ids de los vehículos.
 * @returns Un mapa de id del vehículo a su último kilometraje, número de orden y fecha.
 */
export async function findLastMileageByVehicles(
    vehiculoIds: number[],
): Promise<Map<number, { kilometraje: number; numeroOrden: string; fecha: string }>> {
    if (vehiculoIds.length === 0) {
        return new Map();
    }
    const filas = await OrdenServicio.aggregate<{ _id: number; kilometraje: number; numeroOrden: string; fecha: Date }>([
        { $match: { 'vehiculo.id': { $in: vehiculoIds } } },
        { $sort: { fechaRecepcion: -1 } },
        { $group: { _id: '$vehiculo.id', kilometraje: { $first: '$kilometraje' }, numeroOrden: { $first: '$numeroOrden' }, fecha: { $first: '$fechaRecepcion' } } },
    ]);
    return new Map(filas.map((fila) => [fila._id, { kilometraje: fila.kilometraje, numeroOrden: fila.numeroOrden, fecha: fila.fecha.toISOString() }]));
}

/**
 * Actualiza la placa de un vehículo en todas sus órdenes, abiertas y cerradas (RF29).
 *
 * @param vehiculoId - Id del vehículo.
 * @param placa - Placa nueva.
 * @returns Una promesa que se resuelve al terminar.
 */
export async function updatePlateInOrders(vehiculoId: number, placa: string): Promise<void> {
    await OrdenServicio.updateMany({ 'vehiculo.id': vehiculoId }, { $set: { 'vehiculo.placa': placa } });
}
