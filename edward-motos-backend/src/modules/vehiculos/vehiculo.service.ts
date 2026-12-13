import { normalizeSearchText, type PaginaListado, type PaginaSolicitada, type VehiculoEntrada, type VehiculoResumen } from '@edwar-motos/shared';
import { bigintToNumber } from '../../db/bigint.js';
import { buildPage, createNewestFirstOrder, getPageWindow } from '../../db/paginacion.js';
import { prisma } from '../../db/prisma.js';
import { isUniqueViolation } from '../../db/prisma-errors.js';
import { ApiError } from '../../errors/api-error.js';
import { getActiveClient } from '../clientes/index.js';
import { findLastMileageByVehicles, findOpenOrderNumbersByVehicles, updatePlateInOrders } from '../ordenes-servicio/orden.consultas.js';

const incluir = { marca: true, cliente: true } as const;

type FilaVehiculo = NonNullable<Awaited<ReturnType<typeof prisma.vehiculo.findFirst<{ include: typeof incluir }>>>>;

/**
 * Convierte filas de vehículos en lo que expone la API, con su orden abierta y su último kilometraje.
 *
 * @param filas - Vehículos con su marca y su cliente.
 * @returns Los vehículos para la respuesta.
 */
async function toVehicleSummaries(filas: FilaVehiculo[]): Promise<VehiculoResumen[]> {
    const ids = filas.map((fila) => bigintToNumber(fila.id));
    const [abiertas, kilometrajes] = await Promise.all([findOpenOrderNumbersByVehicles(ids), findLastMileageByVehicles(ids)]);
    return filas.map((fila) => {
        const id = bigintToNumber(fila.id);
        return {
            id,
            placa: fila.placa,
            marca: { id: bigintToNumber(fila.marca.id), nombre: fila.marca.nombre },
            linea: fila.linea,
            modelo: fila.modelo,
            cilindraje: fila.cilindraje,
            cliente: {
                id: bigintToNumber(fila.cliente.id),
                nombre: fila.cliente.nombre,
                identificacion: fila.cliente.identificacion,
                estado: fila.cliente.estado,
            },
            ordenAbierta: abiertas.get(id) ?? null,
            ultimoKilometraje: kilometrajes.get(id) ?? null,
        };
    });
}

/**
 * Lista los vehículos con búsqueda parcial (placa, línea, cliente) y filtros de marca y cliente.
 *
 * @param consulta - Página, tamaño, búsqueda y filtros.
 * @returns La página de vehículos.
 */
export async function listVehicles(
    consulta: PaginaSolicitada & { busqueda?: string; marcaId?: number; clienteId?: number },
): Promise<PaginaListado<VehiculoResumen>> {
    const texto = consulta.busqueda ? normalizeSearchText(consulta.busqueda) : undefined;
    const where = {
        ...(consulta.marcaId ? { marcaId: BigInt(consulta.marcaId) } : {}),
        ...(consulta.clienteId ? { clienteId: BigInt(consulta.clienteId) } : {}),
        ...(texto
            ? { OR: [{ textoBusqueda: { contains: texto } }, { cliente: { textoBusqueda: { contains: texto } } }] }
            : {}),
    };
    const [registros, total] = await Promise.all([
        prisma.vehiculo.findMany({ where, include: incluir, orderBy: createNewestFirstOrder(), ...getPageWindow(consulta) }),
        prisma.vehiculo.count({ where }),
    ]);
    return buildPage(await toVehicleSummaries(registros), total, consulta);
}

/**
 * Busca un vehículo por id.
 *
 * @param id - Id del vehículo.
 * @returns El vehículo.
 * @throws {ApiError} `NO_ENCONTRADO` si no existe.
 */
export async function getVehicle(id: number): Promise<VehiculoResumen> {
    const fila = await prisma.vehiculo.findUnique({ where: { id: BigInt(id) }, include: incluir });
    if (!fila) {
        throw new ApiError('NO_ENCONTRADO', 'El vehículo no existe.');
    }
    const [vehiculo] = await toVehicleSummaries([fila]);
    return vehiculo as VehiculoResumen;
}

/**
 * Comprueba que la marca exista y esté activa.
 *
 * @param marcaId - Id de la marca.
 * @throws {ApiError} `VALIDACION` sobre `marcaId`.
 */
async function assertActiveBrand(marcaId: number): Promise<void> {
    const marca = await prisma.marcaMotocicleta.findUnique({ where: { id: BigInt(marcaId) } });
    if (!marca || marca.estado !== 'ACTIVO') {
        throw new ApiError('VALIDACION', 'Revisa los datos.', [{ campo: 'marcaId', mensaje: 'Selecciona una marca activa.' }]);
    }
}

/**
 * Lanza el error de placa repetida.
 *
 * @param placa - Placa repetida.
 * @throws {ApiError} `VALIDACION` sobre `placa`.
 */
function throwDuplicatePlate(placa: string): never {
    throw new ApiError('VALIDACION', 'Revisa los datos.', [{ campo: 'placa', mensaje: `La placa ${placa} ya está registrada en otro vehículo.` }]);
}

/**
 * Registra un vehículo de un cliente activo.
 *
 * @param datos - Datos validados.
 * @returns El vehículo creado.
 * @throws {ApiError} `VALIDACION` si el cliente o la marca no sirven o la placa ya existe.
 */
export async function createVehicle(datos: VehiculoEntrada): Promise<VehiculoResumen> {
    await Promise.all([getActiveClient(datos.clienteId), assertActiveBrand(datos.marcaId)]);
    try {
        const fila = await prisma.vehiculo.create({
            data: {
                clienteId: BigInt(datos.clienteId),
                marcaId: BigInt(datos.marcaId),
                linea: datos.linea,
                modelo: datos.modelo,
                cilindraje: datos.cilindraje,
                placa: datos.placa,
            },
        });
        return getVehicle(bigintToNumber(fila.id));
    } catch (error) {
        if (isUniqueViolation(error)) {
            throwDuplicatePlate(datos.placa);
        }
        throw error;
    }
}

/**
 * Edita un vehículo. El cliente no cambia aquí (eso es la transferencia). Si cambia la placa, se actualiza
 * también en todas sus órdenes.
 *
 * @param id - Id del vehículo.
 * @param datos - Datos validados (se ignora `clienteId`).
 * @returns El vehículo actualizado.
 * @throws {ApiError} `NO_ENCONTRADO` o `VALIDACION`.
 */
export async function updateVehicle(id: number, datos: VehiculoEntrada): Promise<VehiculoResumen> {
    const actual = await getVehicle(id);
    if (datos.marcaId !== actual.marca.id) {
        await assertActiveBrand(datos.marcaId);
    }
    try {
        await prisma.vehiculo.update({
            where: { id: BigInt(id) },
            data: { marcaId: BigInt(datos.marcaId), linea: datos.linea, modelo: datos.modelo, cilindraje: datos.cilindraje, placa: datos.placa },
        });
    } catch (error) {
        if (isUniqueViolation(error)) {
            throwDuplicatePlate(datos.placa);
        }
        throw error;
    }
    if (datos.placa !== actual.placa) {
        await updatePlateInOrders(id, datos.placa);
    }
    return getVehicle(id);
}

/**
 * Transfiere un vehículo a otro cliente activo. No se transfiere con una orden abierta.
 *
 * @param id - Id del vehículo.
 * @param clienteId - Id del cliente nuevo.
 * @returns El vehículo actualizado.
 * @throws {ApiError} `NO_ENCONTRADO`, `VALIDACION` o `CONFLICTO`.
 */
export async function transferVehicle(id: number, clienteId: number): Promise<VehiculoResumen> {
    const actual = await getVehicle(id);
    if (actual.ordenAbierta) {
        throw new ApiError('CONFLICTO', `No puedes transferir el vehículo: tiene la orden ${actual.ordenAbierta} abierta. Finalízala o cancélala primero.`);
    }
    if (actual.cliente.id === clienteId) {
        throw new ApiError('VALIDACION', 'Revisa los datos.', [{ campo: 'clienteId', mensaje: 'Selecciona un cliente distinto del actual.' }]);
    }
    await getActiveClient(clienteId);
    await prisma.vehiculo.update({ where: { id: BigInt(id) }, data: { clienteId: BigInt(clienteId) } });
    return getVehicle(id);
}
