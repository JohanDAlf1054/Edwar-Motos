import { normalizeSearchText, type ClienteEntrada, type ClienteResumen, type EstadoRegistro, type PaginaListado, type PaginaSolicitada } from '@edwar-motos/shared';
import type { Cliente } from '../../generated/prisma/client.js';
import { bigintToNumber } from '../../db/bigint.js';
import { buildPage, createNewestFirstOrder, getPageWindow } from '../../db/paginacion.js';
import { prisma } from '../../db/prisma.js';
import { isUniqueViolation } from '../../db/prisma-errors.js';
import { ApiError } from '../../errors/api-error.js';
import { findOpenOrdersByClient } from '../ordenes-servicio/orden.consultas.js';

/**
 * Convierte una fila de Prisma en el cliente que expone la API.
 *
 * @param cliente - Fila de la tabla `cliente`.
 * @returns El cliente con ids numéricos y fecha ISO.
 */
export function toClientSummary(cliente: Cliente): ClienteResumen {
    return {
        id: bigintToNumber(cliente.id),
        nombre: cliente.nombre,
        identificacion: cliente.identificacion,
        telefonoPrincipal: cliente.telefonoPrincipal,
        telefonoSecundario: cliente.telefonoSecundario,
        estado: cliente.estado,
        fechaCreacion: cliente.fechaCreacion.toISOString(),
    };
}

/**
 * Lista los clientes con búsqueda parcial (nombre, identificación o teléfono) y filtro de estado.
 *
 * @param consulta - Página, tamaño, búsqueda y estado.
 * @returns La página de clientes, del más reciente al más antiguo.
 */
export async function listClients(
    consulta: PaginaSolicitada & { busqueda?: string; estado?: EstadoRegistro },
): Promise<PaginaListado<ClienteResumen>> {
    const where = {
        ...(consulta.estado ? { estado: consulta.estado } : {}),
        ...(consulta.busqueda ? { textoBusqueda: { contains: normalizeSearchText(consulta.busqueda) } } : {}),
    };
    const [registros, total] = await Promise.all([
        prisma.cliente.findMany({ where, orderBy: createNewestFirstOrder(), ...getPageWindow(consulta) }),
        prisma.cliente.count({ where }),
    ]);
    return buildPage(registros.map(toClientSummary), total, consulta);
}

/**
 * Busca un cliente por id.
 *
 * @param id - Id del cliente.
 * @returns El cliente.
 * @throws {ApiError} `NO_ENCONTRADO` si no existe.
 */
export async function getClient(id: number): Promise<ClienteResumen> {
    const cliente = await prisma.cliente.findUnique({ where: { id: BigInt(id) } });
    if (!cliente) {
        throw new ApiError('NO_ENCONTRADO', 'El cliente no existe.');
    }
    return toClientSummary(cliente);
}

/**
 * Busca un cliente activo, para asociarle vehículos u órdenes.
 *
 * @param id - Id del cliente.
 * @returns El cliente.
 * @throws {ApiError} `VALIDACION` sobre `clienteId` si no existe o está inactivo.
 */
export async function getActiveClient(id: number): Promise<ClienteResumen> {
    const cliente = await prisma.cliente.findUnique({ where: { id: BigInt(id) } });
    if (!cliente || cliente.estado !== 'ACTIVO') {
        throw new ApiError('VALIDACION', 'Revisa los datos.', [{ campo: 'clienteId', mensaje: 'Selecciona un cliente activo.' }]);
    }
    return toClientSummary(cliente);
}

/**
 * Lanza el error de identificación repetida, diciendo si el otro cliente está activo.
 *
 * @param identificacion - Identificación repetida.
 * @returns Nunca devuelve.
 * @throws {ApiError} `VALIDACION` sobre `identificacion`.
 */
async function throwDuplicateId(identificacion: string): Promise<never> {
    const otro = await prisma.cliente.findUnique({ where: { identificacion } });
    const mensaje = otro?.estado === 'INACTIVO'
        ? `Ya existe un cliente inactivo con esta identificación: ${otro.nombre}. Puedes reactivarlo.`
        : `Ya existe un cliente con esta identificación${otro ? `: ${otro.nombre}` : ''}.`;
    throw new ApiError('VALIDACION', 'Revisa los datos.', [{ campo: 'identificacion', mensaje }]);
}

/**
 * Registra un cliente nuevo, activo.
 *
 * @param datos - Datos validados.
 * @returns El cliente creado.
 * @throws {ApiError} `VALIDACION` si la identificación ya existe.
 */
export async function createClient(datos: ClienteEntrada): Promise<ClienteResumen> {
    try {
        const cliente = await prisma.cliente.create({
            data: { ...datos, telefonoSecundario: datos.telefonoSecundario ?? null },
        });
        return toClientSummary(cliente);
    } catch (error) {
        if (isUniqueViolation(error)) {
            return throwDuplicateId(datos.identificacion);
        }
        throw error;
    }
}

/**
 * Edita un cliente activo. No cambia los datos guardados en sus órdenes.
 *
 * @param id - Id del cliente.
 * @param datos - Datos validados.
 * @returns El cliente actualizado.
 * @throws {ApiError} `NO_ENCONTRADO`, `CONFLICTO` si está inactivo o `VALIDACION` si la identificación ya existe.
 */
export async function updateClient(id: number, datos: ClienteEntrada): Promise<ClienteResumen> {
    const actual = await getClient(id);
    if (actual.estado !== 'ACTIVO') {
        throw new ApiError('CONFLICTO', 'El cliente está inactivo. Reactívalo para editarlo.');
    }
    try {
        const cliente = await prisma.cliente.update({
            where: { id: BigInt(id) },
            data: { ...datos, telefonoSecundario: datos.telefonoSecundario ?? null },
        });
        return toClientSummary(cliente);
    } catch (error) {
        if (isUniqueViolation(error)) {
            return throwDuplicateId(datos.identificacion);
        }
        throw error;
    }
}

/**
 * Cambia el estado de un cliente. No se inactiva un cliente con órdenes abiertas.
 *
 * @param id - Id del cliente.
 * @param estado - Estado nuevo.
 * @returns El cliente actualizado.
 * @throws {ApiError} `NO_ENCONTRADO` o `CONFLICTO` si tiene órdenes abiertas.
 */
export async function setClientStatus(id: number, estado: EstadoRegistro): Promise<ClienteResumen> {
    await getClient(id);
    if (estado === 'INACTIVO') {
        const abiertas = await findOpenOrdersByClient(id);
        if (abiertas.length > 0) {
            const lista = abiertas.map((orden) => orden.numeroOrden).join(', ');
            throw new ApiError('CONFLICTO', `No puedes inactivar al cliente: tiene órdenes abiertas (${lista}). Finalízalas o cancélalas primero.`);
        }
    }
    const cliente = await prisma.cliente.update({ where: { id: BigInt(id) }, data: { estado } });
    return toClientSummary(cliente);
}
