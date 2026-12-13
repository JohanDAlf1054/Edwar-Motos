/**
 * Construye los datos de una orden de servicio válida, para que cada prueba cambie solo
 * lo que quiere comprobar.
 *
 * @param cambios - Campos que reemplazan a los de la orden base.
 * @returns Los datos de la orden, listos para `new OrdenServicio(...)`.
 */
export function buildOrderData(cambios: Record<string, unknown> = {}) {
    return {
        numeroOrden: 'OS-2026-0001',
        cliente: {
            id: 1,
            nombre: 'Ana Rodríguez',
            nombreBusqueda: 'ana rodriguez',
            identificacion: '1057000000',
            telefonoPrincipal: '3100000000',
        },
        vehiculo: {
            id: 10,
            placa: 'ABC12D',
            marca: { id: 2, nombre: 'Bajaj' },
            linea: 'Boxer CT 100',
            modelo: 2022,
            cilindraje: 100,
        },
        tecnicoAsignado: { id: 3, nombre: 'Carlos Pérez' },
        creadoPor: { id: 4, nombre: 'Edwar' },
        fechaRecepcion: new Date('2026-11-29T15:00:00Z'),
        kilometraje: 12000,
        total: 0,
        saldo: 0,
        procedimientos: [{ procedimientoId: 5, tipo: 'CATALOGO', nombre: 'Cambio de aceite' }],
        ...cambios,
    };
}
