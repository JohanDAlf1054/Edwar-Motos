import { z } from 'zod';
import { createStrictObjectSchema } from '../comunes/estricto.js';
import { idSchema } from '../comunes/identificador.js';
import { createTextSchema } from '../comunes/texto.js';

/** Placa colombiana de moto: 3 letras, 2 números y una letra final opcional, sin espacios ni guiones. */
export const PATRON_PLACA = /^[A-Z]{3}\d{2}[A-Z]?$/;

/** Placa: se pasa a mayúsculas y se le quitan los espacios y guiones antes de validarla. */
export const placaSchema = z.preprocess(
    (valor) => (typeof valor === 'string' ? valor.toUpperCase().replace(/[\s-]/g, '') : valor),
    z.string().min(1, 'Escribe la placa.').regex(PATRON_PLACA, 'La placa debe tener 3 letras y 2 números, y una letra final opcional.'),
);

/** Año de modelo más bajo que admite el sistema. */
export const MODELO_MINIMO = 1970;

/** Datos de un vehículo que se escriben al registrarlo o editarlo. */
export const vehiculoEntradaSchema = createStrictObjectSchema({
    clienteId: idSchema,
    marcaId: idSchema,
    linea: createTextSchema({ max: 60 }),
    modelo: z.coerce.number().int().min(MODELO_MINIMO, 'Selecciona el modelo.').max(new Date().getFullYear() + 1, 'Selecciona el modelo.'),
    cilindraje: z.coerce.number().int('El cilindraje debe ser un número entero entre 50 y 2.500.').min(50, 'El cilindraje debe ser un número entero entre 50 y 2.500.').max(2500, 'El cilindraje debe ser un número entero entre 50 y 2.500.'),
    placa: placaSchema,
});
export type VehiculoEntrada = z.infer<typeof vehiculoEntradaSchema>;

/** Cuerpo de la transferencia de un vehículo a otro cliente. */
export const transferenciaVehiculoSchema = createStrictObjectSchema({ clienteId: idSchema });

/** Marca como la devuelve la API. */
export interface MarcaResumen {
    id: number;
    nombre: string;
}

/** Vehículo tal como lo devuelve la API. */
export interface VehiculoResumen {
    id: number;
    placa: string;
    marca: MarcaResumen;
    linea: string;
    modelo: number;
    cilindraje: number;
    cliente: { id: number; nombre: string; identificacion: string; estado: 'ACTIVO' | 'INACTIVO' };
    /** Número de la orden abierta del vehículo, si tiene una. */
    ordenAbierta: string | null;
    /** Kilometraje de la última orden del vehículo, si tiene órdenes. */
    ultimoKilometraje: { kilometraje: number; numeroOrden: string; fecha: string } | null;
}
