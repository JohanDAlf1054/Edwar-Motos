import {
    CAMPOS_ROL_EDITADOS,
    ESTADOS_ORDEN,
    ESTADOS_PROCEDIMIENTO,
    entradaBitacoraSchema,
    type EntradaBitacoraInput,
} from '@edwar-motos/shared';
import { describe, expect, it } from 'vitest';
import { ROTULOS_ESTADO_ORDEN, ROTULOS_ESTADO_PROCEDIMIENTO, buildAuditDetail } from '../bitacora.detalle.js';

const BASE = { registroId: '12', registroEtiqueta: 'OS-2026-0012', usuarioId: 4 };

/**
 * Valida una entrada con el esquema compartido, como hace el servicio, y compone su detalle.
 *
 * @param entrada - Entrada sin validar.
 * @returns El detalle compuesto.
 */
function detailOf(entrada: EntradaBitacoraInput): string {
    return buildAuditDetail(entradaBitacoraSchema.parse(entrada));
}

describe('buildAuditDetail', () => {
    it.each<[string, EntradaBitacoraInput, string]>([
        [
            'CAMBIO_ESTADO',
            { ...BASE, modulo: 'ORDENES_SERVICIO', accion: 'CAMBIO_ESTADO', estadoAnterior: 'RECIBIDA', estadoNuevo: 'LISTA_PARA_ENTREGA' },
            'Estado de la orden: de Recibida a Lista para entrega.',
        ],
        [
            'CAMBIO_ESTADO_PROCEDIMIENTO',
            {
                ...BASE,
                modulo: 'ORDENES_SERVICIO',
                accion: 'CAMBIO_ESTADO_PROCEDIMIENTO',
                procedimiento: 'Cambio de aceite',
                estadoAnterior: 'SIN_REALIZAR',
                estadoNuevo: 'EN_PROCESO',
            },
            'Procedimiento «Cambio de aceite»: de Sin realizar a En proceso.',
        ],
        ['CREACION', { ...BASE, modulo: 'ROLES', accion: 'CREACION' }, 'Rol creado.'],
        ['ELIMINACION', { ...BASE, modulo: 'ROLES', accion: 'ELIMINACION' }, 'Rol eliminado.'],
        [
            'EDICION con un campo',
            { ...BASE, modulo: 'ROLES', accion: 'EDICION', camposModificados: ['DESCRIPCION'] },
            'Campos modificados: descripción.',
        ],
        [
            'EDICION con varios campos',
            { ...BASE, modulo: 'ROLES', accion: 'EDICION', camposModificados: ['NOMBRE', 'DESCRIPCION', 'PERMISOS'] },
            'Campos modificados: nombre, descripción, permisos.',
        ],
        [
            'CAMBIO_ROL',
            { ...BASE, modulo: 'USUARIOS', accion: 'CAMBIO_ROL', rolAnterior: 'Técnico', rolNuevo: 'Administrador' },
            'Rol de Técnico a Administrador.',
        ],
        [
            'FALLO_ENVIO_CORREO',
            { ...BASE, modulo: 'USUARIOS', accion: 'FALLO_ENVIO_CORREO', motivo: 'Tiempo de espera agotado.' },
            'No se pudo enviar el correo de recuperación: Tiempo de espera agotado.',
        ],
    ])('compone el detalle de %s', (_nombre, entrada, esperado) => {
        expect(detailOf(entrada)).toBe(esperado);
    });

    it('no incluye en el detalle la etiqueta ni el id del usuario', () => {
        const detalle = detailOf({ ...BASE, modulo: 'ROLES', accion: 'CREACION' });

        expect(detalle).not.toContain('OS-2026-0012');
        expect(detalle).not.toContain('4');
    });

    it('queda por debajo de 2000 caracteres con los textos libres en su máximo', () => {
        const entradas: EntradaBitacoraInput[] = [
            {
                ...BASE,
                modulo: 'ORDENES_SERVICIO',
                accion: 'CAMBIO_ESTADO_PROCEDIMIENTO',
                procedimiento: 'p'.repeat(120),
                estadoAnterior: 'SIN_REALIZAR',
                estadoNuevo: 'FINALIZADO',
            },
            { ...BASE, modulo: 'USUARIOS', accion: 'CAMBIO_ROL', rolAnterior: 'a'.repeat(100), rolNuevo: 'b'.repeat(100) },
            { ...BASE, modulo: 'USUARIOS', accion: 'FALLO_ENVIO_CORREO', motivo: 'm'.repeat(300) },
            { ...BASE, modulo: 'ROLES', accion: 'EDICION', camposModificados: [...CAMPOS_ROL_EDITADOS] },
        ];

        for (const entrada of entradas) {
            expect(detailOf(entrada).length).toBeLessThan(2000);
        }
    });
});

describe('rótulos de estado', () => {
    it('cubren cada estado de una orden y de un procedimiento, con texto', () => {
        expect(Object.keys(ROTULOS_ESTADO_ORDEN).sort()).toEqual([...ESTADOS_ORDEN].sort());
        expect(Object.keys(ROTULOS_ESTADO_PROCEDIMIENTO).sort()).toEqual([...ESTADOS_PROCEDIMIENTO].sort());
        for (const rotulo of [...Object.values(ROTULOS_ESTADO_ORDEN), ...Object.values(ROTULOS_ESTADO_PROCEDIMIENTO)]) {
            expect(rotulo.trim()).not.toBe('');
        }
    });

    it('están congelados', () => {
        expect(Object.isFrozen(ROTULOS_ESTADO_ORDEN)).toBe(true);
        expect(Object.isFrozen(ROTULOS_ESTADO_PROCEDIMIENTO)).toBe(true);
    });
});
