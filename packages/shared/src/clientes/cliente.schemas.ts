import { z } from 'zod';
import { estadoRegistroSchema, type EstadoRegistro } from '../enums.js';
import { createStrictObjectSchema } from '../comunes/estricto.js';
import { createTextSchema } from '../comunes/texto.js';

/** Mensaje de un teléfono que no cumple el formato de celular colombiano. */
export const MENSAJE_TELEFONO = 'El teléfono debe tener 10 dígitos y empezar por 3.';

/**
 * Quita los espacios de un texto antes de validarlo como número, para aceptar «310 123 4567».
 *
 * @param valor - Valor recibido.
 * @returns El texto sin espacios, o el mismo valor si no es texto.
 */
function removeSpaces(valor: unknown): unknown {
    return typeof valor === 'string' ? valor.replace(/\s/g, '') : valor;
}

/** Teléfono celular: 10 dígitos que empiezan por 3. */
export const telefonoSchema = z.preprocess(removeSpaces, z.string().regex(/^3\d{9}$/, MENSAJE_TELEFONO));

/** Cédula de ciudadanía: entre 6 y 10 dígitos. */
export const identificacionSchema = z.preprocess(
    removeSpaces,
    z.string().regex(/^\d{6,10}$/, 'La identificación debe tener entre 6 y 10 dígitos.'),
);

/** Datos de un cliente que se escriben al crearlo o editarlo. */
export const clienteEntradaSchema = createStrictObjectSchema({
    nombre: createTextSchema({ max: 120 }),
    identificacion: identificacionSchema,
    telefonoPrincipal: telefonoSchema,
    telefonoSecundario: z.preprocess(
        (valor) => (typeof valor === 'string' && valor.trim() === '' ? null : removeSpaces(valor)),
        z.string().regex(/^3\d{9}$/, MENSAJE_TELEFONO).nullable().optional(),
    ),
}).refine((cliente) => !cliente.telefonoSecundario || cliente.telefonoSecundario !== cliente.telefonoPrincipal, {
    path: ['telefonoSecundario'],
    error: 'El teléfono secundario debe ser distinto del principal.',
});
export type ClienteEntrada = z.infer<typeof clienteEntradaSchema>;

/** Filtro de estado del listado de clientes. */
export const filtroEstadoClienteSchema = estadoRegistroSchema.optional();

/** Cliente tal como lo devuelve la API en el listado. */
export interface ClienteResumen {
    id: number;
    nombre: string;
    identificacion: string;
    telefonoPrincipal: string;
    telefonoSecundario: string | null;
    estado: EstadoRegistro;
    fechaCreacion: string;
}
