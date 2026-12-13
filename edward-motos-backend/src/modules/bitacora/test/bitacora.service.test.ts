import type { EntradaBitacoraInput } from '@edwar-motos/shared';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropTestDatabase, openTestDatabase } from '../../../test-utils/mongo.js';
import { Bitacora } from '../bitacora.model.js';
import { recordAuditEntry } from '../bitacora.service.js';

const BASE = { registroId: '6b0cfc9f06ee419cad3aafbf', registroEtiqueta: 'OS-2026-0012', usuarioId: 4 };

const CAMBIO_ESTADO: EntradaBitacoraInput = {
    ...BASE,
    modulo: 'ORDENES_SERVICIO',
    accion: 'CAMBIO_ESTADO',
    estadoAnterior: 'RECIBIDA',
    estadoNuevo: 'EN_PROCESO',
};

beforeAll(openTestDatabase);
afterAll(dropTestDatabase);
beforeEach(async () => {
    // La bitácora rechaza deleteMany: el vaciado de las pruebas usa el driver nativo, solo aquí
    await Bitacora.collection.deleteMany({});
});

/**
 * Cuenta los registros de la bitácora.
 *
 * @returns El número de documentos de la colección.
 */
function countEntries(): Promise<number> {
    return Bitacora.countDocuments();
}

describe('recordAuditEntry: qué guarda', () => {
    it('guarda módulo, registro afectado, usuario, acción, detalle y fecha de un cambio de estado', async () => {
        const antes = Date.now();
        const registro = await recordAuditEntry(CAMBIO_ESTADO);

        expect(registro).toMatchObject({
            modulo: 'ORDENES_SERVICIO',
            registroId: '6b0cfc9f06ee419cad3aafbf',
            registroEtiqueta: 'OS-2026-0012',
            registroEtiquetaBusqueda: 'os-2026-0012',
            usuarioId: 4,
            accion: 'CAMBIO_ESTADO',
            detalle: 'Estado de la orden: de Recibida a En proceso.',
        });
        expect(registro.id).toMatch(/^[0-9a-f]{24}$/);
        expect(registro).not.toHaveProperty('eventoId');
        expect(registro.fecha.getTime()).toBeGreaterThanOrEqual(antes - 1);
        expect(registro.fecha.getTime()).toBeLessThanOrEqual(Date.now() + 1);

        const guardado = await Bitacora.findById(registro.id).lean();
        expect(guardado).toMatchObject({ modulo: 'ORDENES_SERVICIO', accion: 'CAMBIO_ESTADO', usuarioId: 4 });
    });

    it.each<[string, EntradaBitacoraInput, string]>([
        [
            'un cambio de estado de un procedimiento',
            {
                ...BASE,
                modulo: 'ORDENES_SERVICIO',
                accion: 'CAMBIO_ESTADO_PROCEDIMIENTO',
                procedimiento: 'Cambio de aceite',
                estadoAnterior: 'EN_PROCESO',
                estadoNuevo: 'FINALIZADO',
            },
            'Procedimiento «Cambio de aceite»: de En proceso a Finalizado.',
        ],
        ['la creación de un rol', { ...BASE, registroId: '7', registroEtiqueta: 'Recepción', modulo: 'ROLES', accion: 'CREACION' }, 'Rol creado.'],
        [
            'la edición de un rol',
            { ...BASE, registroId: '7', registroEtiqueta: 'Recepción', modulo: 'ROLES', accion: 'EDICION', camposModificados: ['NOMBRE', 'PERMISOS'] },
            'Campos modificados: nombre, permisos.',
        ],
        ['la eliminación de un rol', { ...BASE, registroId: '7', registroEtiqueta: 'Recepción', modulo: 'ROLES', accion: 'ELIMINACION' }, 'Rol eliminado.'],
        [
            'el cambio del rol de un usuario',
            { ...BASE, registroId: '9', registroEtiqueta: 'Ana Pérez', modulo: 'USUARIOS', accion: 'CAMBIO_ROL', rolAnterior: 'Técnico', rolNuevo: 'Administrador' },
            'Rol de Técnico a Administrador.',
        ],
        [
            'la falla del correo de recuperación',
            { ...BASE, registroId: '9', registroEtiqueta: 'Ana Pérez', modulo: 'USUARIOS', accion: 'FALLO_ENVIO_CORREO', motivo: 'Tiempo de espera agotado.' },
            'No se pudo enviar el correo de recuperación: Tiempo de espera agotado.',
        ],
    ])('guarda %s con su detalle', async (_nombre, entrada, detalle) => {
        const registro = await recordAuditEntry(entrada);

        expect(registro).toMatchObject({ modulo: entrada.modulo, accion: entrada.accion, detalle });
        expect(await countEntries()).toBe(1);
    });

    it('guarda la etiqueta tal cual y su forma normalizada, sin tildes ni mayúsculas', async () => {
        const registro = await recordAuditEntry({
            ...BASE,
            registroId: '7',
            registroEtiqueta: 'Recepción Técnica',
            modulo: 'ROLES',
            accion: 'CREACION',
        });

        expect(registro.registroEtiqueta).toBe('Recepción Técnica');
        expect(registro.registroEtiquetaBusqueda).toBe('recepcion tecnica');
    });

    it('guarda el usuario que llega como texto de dígitos como número', async () => {
        const registro = await recordAuditEntry({ ...CAMBIO_ESTADO, usuarioId: '12' as unknown as number });

        expect(registro.usuarioId).toBe(12);
    });

    it('guarda solo los campos de la bitácora y ningún dato personal', async () => {
        const registro = await recordAuditEntry(CAMBIO_ESTADO);
        const guardado = await Bitacora.findById(registro.id).lean();

        expect(Object.keys(guardado!).sort()).toEqual(
            ['_id', 'accion', 'detalle', 'fecha', 'modulo', 'registroEtiqueta', 'registroEtiquetaBusqueda', 'registroId', 'usuarioId'],
        );
    });

    it('acepta los límites exactos: etiqueta de 120 caracteres y motivo de 300', async () => {
        const registro = await recordAuditEntry({
            ...BASE,
            registroEtiqueta: 'e'.repeat(120),
            modulo: 'USUARIOS',
            accion: 'FALLO_ENVIO_CORREO',
            motivo: 'm'.repeat(300),
        });

        expect(registro.registroEtiqueta).toHaveLength(120);
        expect(registro.detalle).toContain('m'.repeat(300));
    });
});

describe('recordAuditEntry: entradas rechazadas', () => {
    it.each<[string, Record<string, unknown>]>([
        ['una acción en el módulo que no le corresponde', { ...CAMBIO_ESTADO, modulo: 'ROLES' }],
        ['la creación de una orden', { ...BASE, modulo: 'ORDENES_SERVICIO', accion: 'CREACION' }],
        ['un detalle escrito por quien llama', { ...CAMBIO_ESTADO, detalle: 'Texto libre' }],
        ['una fecha enviada por quien llama', { ...CAMBIO_ESTADO, fecha: new Date(0) }],
        ['una contraseña en un campo extra', { ...CAMBIO_ESTADO, contrasena: 'Secreta1!' }],
        ['una etiqueta de 121 caracteres', { ...CAMBIO_ESTADO, registroEtiqueta: 'e'.repeat(121) }],
        ['un estado fuera del ENUM', { ...CAMBIO_ESTADO, estadoNuevo: 'ARCHIVADA' }],
        ['un usuario inválido', { ...CAMBIO_ESTADO, usuarioId: 0 }],
        [
            'un hash de contraseña en el motivo',
            { ...BASE, modulo: 'USUARIOS', accion: 'FALLO_ENVIO_CORREO', motivo: 'hash $argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA' },
        ],
        [
            'un token en el motivo',
            { ...BASE, modulo: 'USUARIOS', accion: 'FALLO_ENVIO_CORREO', motivo: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.firma' },
        ],
        [
            'un correo en el motivo',
            { ...BASE, modulo: 'USUARIOS', accion: 'FALLO_ENVIO_CORREO', motivo: '550 rechazado: ana@ejemplo.com' },
        ],
    ])('rechaza %s y no guarda nada', async (_nombre, entrada) => {
        await expect(recordAuditEntry(entrada as unknown as EntradaBitacoraInput)).rejects.toBeInstanceOf(ZodError);
        expect(await countEntries()).toBe(0);
    });
});

describe('recordAuditEntry: transacción de MongoDB', () => {
    it('guarda el registro si quien llama confirma su transacción', async () => {
        const session = await mongoose.startSession();
        try {
            await session.withTransaction(async () => {
                await recordAuditEntry(CAMBIO_ESTADO, { session });
            });
        } finally {
            await session.endSession();
        }

        expect(await countEntries()).toBe(1);
    });

    it('no guarda nada si quien llama revierte su transacción', async () => {
        const session = await mongoose.startSession();
        try {
            session.startTransaction();
            await recordAuditEntry(CAMBIO_ESTADO, { session });
            expect(await Bitacora.countDocuments().session(session)).toBe(1);
            await session.abortTransaction();
        } finally {
            await session.endSession();
        }

        expect(await countEntries()).toBe(0);
    });

    it('no es visible fuera de la transacción hasta que se confirma', async () => {
        const session = await mongoose.startSession();
        try {
            session.startTransaction();
            await recordAuditEntry(CAMBIO_ESTADO, { session });
            expect(await countEntries()).toBe(0);
            await session.commitTransaction();
        } finally {
            await session.endSession();
        }

        expect(await countEntries()).toBe(1);
    });

    it('guarda por sí solo, sin transacción, cuando no se aporta una sesión', async () => {
        await recordAuditEntry(CAMBIO_ESTADO);
        await recordAuditEntry({ ...CAMBIO_ESTADO, registroEtiqueta: 'OS-2026-0013' }, {});

        expect(await countEntries()).toBe(2);
    });
});

describe('recordAuditEntry: eventoId idempotente', () => {
    const CON_EVENTO: EntradaBitacoraInput = {
        ...BASE,
        registroId: '7',
        registroEtiqueta: 'Recepción',
        modulo: 'ROLES',
        accion: 'CREACION',
        eventoId: 15,
    };

    it('guarda el id del evento en el registro', async () => {
        const registro = await recordAuditEntry(CON_EVENTO);

        expect(registro.eventoId).toBe(15);
        expect(await Bitacora.findOne({ eventoId: 15 }).lean()).toMatchObject({ registroId: '7' });
    });

    it('devuelve el registro existente, sin error ni duplicado, al repetir el mismo evento', async () => {
        const primero = await recordAuditEntry(CON_EVENTO);
        const segundo = await recordAuditEntry(CON_EVENTO);

        expect(segundo).toEqual(primero);
        expect(await countEntries()).toBe(1);
    });

    it('devuelve el registro original aunque el reintento traiga otros datos', async () => {
        const primero = await recordAuditEntry(CON_EVENTO);
        const segundo = await recordAuditEntry({ ...CON_EVENTO, registroEtiqueta: 'Otro nombre' });

        expect(segundo.id).toBe(primero.id);
        expect(segundo.registroEtiqueta).toBe('Recepción');
    });

    it('resuelve la carrera de dos llamadas simultáneas con el mismo evento: un registro y ningún error', async () => {
        const resultados = await Promise.all(Array.from({ length: 5 }, () => recordAuditEntry(CON_EVENTO)));

        expect(await countEntries()).toBe(1);
        expect(new Set(resultados.map((registro) => registro.id)).size).toBe(1);
    });

    it('crea dos registros para dos eventos distintos con el mismo contenido', async () => {
        await recordAuditEntry(CON_EVENTO);
        await recordAuditEntry({ ...CON_EVENTO, eventoId: 16 });

        expect(await countEntries()).toBe(2);
    });

    it('crea dos registros idénticos cuando no traen eventoId', async () => {
        await recordAuditEntry(CAMBIO_ESTADO);
        await recordAuditEntry(CAMBIO_ESTADO);

        expect(await countEntries()).toBe(2);
    });

    it('propaga el error de una clave duplicada que no es del eventoId', async () => {
        const duplicado = Object.assign(new Error('duplicado'), { code: 11000, keyPattern: { otro: 1 } });
        const crear = vi.spyOn(Bitacora.prototype, 'save').mockRejectedValueOnce(duplicado as never);

        await expect(recordAuditEntry(CON_EVENTO)).rejects.toBe(duplicado);
        crear.mockRestore();
    });

    it('rechaza un eventoId junto con una sesión y no guarda nada', async () => {
        const session = await mongoose.startSession();
        try {
            await expect(recordAuditEntry(CON_EVENTO, { session })).rejects.toThrow('no se escribe dentro de una transacción');
        } finally {
            await session.endSession();
        }

        expect(await countEntries()).toBe(0);
    });

    it('propaga el error si no hay un registro que devolver tras la clave duplicada del evento', async () => {
        const duplicado = Object.assign(new Error('duplicado'), { code: 11000, keyPattern: { eventoId: 1 } });
        const crear = vi.spyOn(Bitacora.prototype, 'save').mockRejectedValueOnce(duplicado as never);

        await expect(recordAuditEntry(CON_EVENTO)).rejects.toBe(duplicado);
        crear.mockRestore();
    });

    it('propaga cualquier otro fallo de MongoDB sin guardar nada', async () => {
        const fallo = new Error('MongoDB no responde');
        const crear = vi.spyOn(Bitacora.prototype, 'save').mockRejectedValueOnce(fallo as never);

        await expect(recordAuditEntry(CAMBIO_ESTADO)).rejects.toBe(fallo);
        crear.mockRestore();
        expect(await countEntries()).toBe(0);
    });
});
