import { describe, expect, it } from 'vitest';
import {
    ACCIONES_BITACORA,
    ACCIONES_POR_MODULO_BITACORA,
    ESTADOS_ORDEN,
    ESTADOS_PROCEDIMIENTO,
    MODULOS_BITACORA,
} from '../../enums.js';
import {
    CAMPOS_ROL_EDITADOS,
    createAuditTextSchema,
    entradaBitacoraSchema,
    type EntradaBitacoraInput,
} from '../bitacora.schemas.js';

const BASE = { registroId: '6b0cfc9f06ee419cad3aafbf', registroEtiqueta: 'OS-2026-0012', usuarioId: 4 };

/** Una entrada válida de cada una de las siete acciones. */
const VALIDAS: Record<string, EntradaBitacoraInput> = {
    CAMBIO_ESTADO: { ...BASE, modulo: 'ORDENES_SERVICIO', accion: 'CAMBIO_ESTADO', estadoAnterior: 'RECIBIDA', estadoNuevo: 'EN_PROCESO' },
    CAMBIO_ESTADO_PROCEDIMIENTO: {
        ...BASE,
        modulo: 'ORDENES_SERVICIO',
        accion: 'CAMBIO_ESTADO_PROCEDIMIENTO',
        procedimiento: 'Cambio de aceite',
        estadoAnterior: 'SIN_REALIZAR',
        estadoNuevo: 'EN_PROCESO',
    },
    CREACION: { ...BASE, modulo: 'ROLES', accion: 'CREACION' },
    EDICION: { ...BASE, modulo: 'ROLES', accion: 'EDICION', camposModificados: ['NOMBRE', 'PERMISOS'] },
    ELIMINACION: { ...BASE, modulo: 'ROLES', accion: 'ELIMINACION' },
    CAMBIO_ROL: { ...BASE, modulo: 'USUARIOS', accion: 'CAMBIO_ROL', rolAnterior: 'Técnico', rolNuevo: 'Administrador' },
    FALLO_ENVIO_CORREO: { ...BASE, modulo: 'USUARIOS', accion: 'FALLO_ENVIO_CORREO', motivo: 'Tiempo de espera agotado.' },
};

/**
 * Construye una entrada válida de la acción indicada con campos cambiados o añadidos.
 *
 * @param accion - Acción de la entrada base.
 * @param cambios - Campos que reemplazan a los de la entrada base.
 * @returns La entrada modificada.
 */
function buildEntry(accion: string, cambios: Record<string, unknown> = {}): Record<string, unknown> {
    return { ...VALIDAS[accion], ...cambios };
}

/**
 * Indica si el esquema rechaza la entrada.
 *
 * @param entrada - Entrada que se va a validar.
 * @returns `true` si la validación falla.
 */
function isRejected(entrada: unknown): boolean {
    return !entradaBitacoraSchema.safeParse(entrada).success;
}

describe('entradaBitacoraSchema', () => {
    it('tiene una entrada válida de cada acción de la bitácora', () => {
        expect(Object.keys(VALIDAS).sort()).toEqual([...ACCIONES_BITACORA].sort());
    });

    it.each(Object.keys(VALIDAS))('acepta una entrada válida de %s', (accion) => {
        const resultado = entradaBitacoraSchema.safeParse(VALIDAS[accion]);

        expect(resultado.success).toBe(true);
        expect(resultado.data).toMatchObject({ accion, modulo: VALIDAS[accion]?.modulo });
    });

    it('las ramas de la unión son exactamente las combinaciones de ACCIONES_POR_MODULO_BITACORA', () => {
        const deLaUnion = entradaBitacoraSchema.options.map((rama) => `${rama.shape.modulo.value}/${rama.shape.accion.value}`);
        const deLaRelacion = Object.entries(ACCIONES_POR_MODULO_BITACORA).flatMap(([modulo, acciones]) =>
            acciones.map((accion) => `${modulo}/${accion}`),
        );

        expect(deLaUnion.sort()).toEqual(deLaRelacion.sort());
    });

    it('cada módulo de las entradas válidas es el que ACCIONES_POR_MODULO_BITACORA le da a su acción', () => {
        for (const [accion, entrada] of Object.entries(VALIDAS)) {
            const modulo = entrada.modulo as keyof typeof ACCIONES_POR_MODULO_BITACORA;
            expect(ACCIONES_POR_MODULO_BITACORA[modulo]).toContain(accion);
        }
    });

    it.each(Object.keys(VALIDAS))('rechaza %s en cada módulo que no es el suyo', (accion) => {
        for (const modulo of MODULOS_BITACORA) {
            if (modulo !== VALIDAS[accion]?.modulo) {
                expect(isRejected(buildEntry(accion, { modulo }))).toBe(true);
            }
        }
    });

    it('rechaza la creación de una orden, que RNF16 no registra', () => {
        expect(isRejected({ ...BASE, modulo: 'ORDENES_SERVICIO', accion: 'CREACION' })).toBe(true);
    });

    it.each([['BORRADO'], [undefined], [null], [7]])('rechaza la acción %j', (accion) => {
        expect(isRejected({ ...BASE, modulo: 'ROLES', accion })).toBe(true);
    });

    it.each([['CLIENTES'], [undefined], [null]])('rechaza el módulo %j', (modulo) => {
        expect(isRejected(buildEntry('CREACION', { modulo }))).toBe(true);
    });

    it.each([null, undefined, 'texto', 5, []])('rechaza %j como entrada', (entrada) => {
        expect(isRejected(entrada)).toBe(true);
    });

    it.each(Object.keys(VALIDAS))('rechaza un detalle, una fecha o un campo desconocido en %s', (accion) => {
        for (const campo of ['detalle', 'fecha', 'contrasena', 'token']) {
            expect(isRejected(buildEntry(accion, { [campo]: 'x' }))).toBe(true);
        }
    });

    it('rechaza un campo propio de otra acción', () => {
        expect(isRejected(buildEntry('CREACION', { estadoNuevo: 'EN_PROCESO' }))).toBe(true);
    });

    it.each(['registroId', 'registroEtiqueta', 'usuarioId'])('exige %s', (campo) => {
        const entrada = buildEntry('CREACION');
        delete entrada[campo];

        expect(isRejected(entrada)).toBe(true);
    });

    describe('registroId y registroEtiqueta', () => {
        it('aceptan un id numérico como texto y un ObjectId', () => {
            expect(isRejected(buildEntry('CREACION', { registroId: '15' }))).toBe(false);
            expect(isRejected(buildEntry('CREACION', { registroId: 'a'.repeat(24) }))).toBe(false);
        });

        it('rechazan un id vacío, de solo espacios, de más de 24 caracteres o que no es texto', () => {
            for (const registroId of ['', '   ', 'a'.repeat(25), 15, null, undefined]) {
                expect(isRejected(buildEntry('CREACION', { registroId }))).toBe(true);
            }
        });

        it.each([
            ['un correo', 'ana@ejemplo.com'],
            ['un hash', '$argon2id$v=19$m=1'],
            ['un token', 'eyJa.eyJb.c'],
            ['un filtro de MongoDB', '{"$gt":""}'],
            ['un ObjectId con una letra fuera de hexadecimal', 'g'.repeat(24)],
            ['un ObjectId de 23 caracteres', 'a'.repeat(23)],
            ['un número con ceros a la izquierda', '007'],
            ['cero', '0'],
            ['un número negativo', '-5'],
            ['un decimal', '1.5'],
            ['un número en notación científica', '1e3'],
            ['un número fuera del rango seguro', '9007199254740992'],
            ['un número de 17 dígitos', '12345678901234567'],
            ['un id con espacios', ' 7'],
        ])('rechazan como registroId %s', (_nombre, registroId) => {
            expect(isRejected(buildEntry('CREACION', { registroId }))).toBe(true);
        });

        it.each([['7'], ['15'], ['9007199254740991'], ['6B0CFC9F06EE419CAD3AAFBF'], ['0123456789abcdef01234567'], ['123456789012345678901234']])(
            'aceptan como registroId «%s»',
            (registroId) => {
                expect(isRejected(buildEntry('CREACION', { registroId }))).toBe(false);
            },
        );

        it('aceptan la etiqueta de 120 caracteres y rechazan la de 121', () => {
            expect(isRejected(buildEntry('CREACION', { registroEtiqueta: 'a'.repeat(120) }))).toBe(false);
            expect(isRejected(buildEntry('CREACION', { registroEtiqueta: 'a'.repeat(121) }))).toBe(true);
        });

        it('recortan los espacios de la etiqueta y rechazan una vacía', () => {
            const resultado = entradaBitacoraSchema.parse(buildEntry('CREACION', { registroEtiqueta: '  Técnico  ' }));

            expect(resultado.registroEtiqueta).toBe('Técnico');
            expect(isRejected(buildEntry('CREACION', { registroEtiqueta: '   ' }))).toBe(true);
        });
    });

    describe('usuarioId y eventoId', () => {
        it('aceptan un id numérico y el texto de sus dígitos', () => {
            expect(entradaBitacoraSchema.parse(buildEntry('CREACION', { usuarioId: '9' })).usuarioId).toBe(9);
        });

        it.each([0, -1, 1.5, '0', 'abc', null, Number.MAX_SAFE_INTEGER + 1])('rechazan %j como usuarioId', (usuarioId) => {
            expect(isRejected(buildEntry('CREACION', { usuarioId }))).toBe(true);
        });

        it('aceptan un eventoId o su ausencia y rechazan uno inválido', () => {
            expect(entradaBitacoraSchema.parse(buildEntry('CREACION', { eventoId: 15 })).eventoId).toBe(15);
            expect(entradaBitacoraSchema.parse(buildEntry('CREACION')).eventoId).toBeUndefined();
            for (const eventoId of [0, -2, 1.5, 'x', null]) {
                expect(isRejected(buildEntry('CREACION', { eventoId }))).toBe(true);
            }
        });
    });

    describe('CAMBIO_ESTADO', () => {
        it('acepta cada estado de una orden como anterior y como nuevo', () => {
            for (const estado of ESTADOS_ORDEN) {
                expect(isRejected(buildEntry('CAMBIO_ESTADO', { estadoAnterior: estado, estadoNuevo: estado }))).toBe(false);
            }
        });

        it.each([['estadoAnterior'], ['estadoNuevo']])('exige %s y rechaza un estado fuera del ENUM', (campo) => {
            expect(isRejected(buildEntry('CAMBIO_ESTADO', { [campo]: 'ARCHIVADA' }))).toBe(true);
            expect(isRejected(buildEntry('CAMBIO_ESTADO', { [campo]: undefined }))).toBe(true);
        });
    });

    describe('CAMBIO_ESTADO_PROCEDIMIENTO', () => {
        it('acepta cada estado de un procedimiento', () => {
            for (const estado of ESTADOS_PROCEDIMIENTO) {
                expect(isRejected(buildEntry('CAMBIO_ESTADO_PROCEDIMIENTO', { estadoNuevo: estado }))).toBe(false);
            }
        });

        it('rechaza un estado de orden que no es de procedimiento', () => {
            expect(isRejected(buildEntry('CAMBIO_ESTADO_PROCEDIMIENTO', { estadoNuevo: 'FINALIZADA' }))).toBe(true);
        });

        it('acepta el nombre del procedimiento en 120 caracteres y rechaza 121 o vacío', () => {
            expect(isRejected(buildEntry('CAMBIO_ESTADO_PROCEDIMIENTO', { procedimiento: 'a'.repeat(120) }))).toBe(false);
            for (const procedimiento of ['a'.repeat(121), '', undefined]) {
                expect(isRejected(buildEntry('CAMBIO_ESTADO_PROCEDIMIENTO', { procedimiento }))).toBe(true);
            }
        });
    });

    describe('EDICION', () => {
        it('acepta cada campo editable y todos a la vez', () => {
            for (const campo of CAMPOS_ROL_EDITADOS) {
                expect(isRejected(buildEntry('EDICION', { camposModificados: [campo] }))).toBe(false);
            }
            expect(isRejected(buildEntry('EDICION', { camposModificados: [...CAMPOS_ROL_EDITADOS] }))).toBe(false);
        });

        it.each([[[]], [['NOMBRE', 'NOMBRE']], [['CORREO']], ['NOMBRE'], [undefined], [null]])(
            'rechaza camposModificados = %j',
            (camposModificados) => {
                expect(isRejected(buildEntry('EDICION', { camposModificados }))).toBe(true);
            },
        );
    });

    describe('CAMBIO_ROL', () => {
        it('acepta los dos roles en 100 caracteres y rechaza 101 o vacío', () => {
            for (const campo of ['rolAnterior', 'rolNuevo']) {
                expect(isRejected(buildEntry('CAMBIO_ROL', { [campo]: 'a'.repeat(100) }))).toBe(false);
                for (const valor of ['a'.repeat(101), '', undefined]) {
                    expect(isRejected(buildEntry('CAMBIO_ROL', { [campo]: valor }))).toBe(true);
                }
            }
        });
    });

    describe('FALLO_ENVIO_CORREO', () => {
        it('acepta el motivo en 300 caracteres y rechaza 301 o vacío', () => {
            expect(isRejected(buildEntry('FALLO_ENVIO_CORREO', { motivo: 'a'.repeat(300) }))).toBe(false);
            for (const motivo of ['a'.repeat(301), '', undefined]) {
                expect(isRejected(buildEntry('FALLO_ENVIO_CORREO', { motivo }))).toBe(true);
            }
        });
    });

    describe('datos sensibles en los textos libres', () => {
        const CAMPOS_LIBRES: Array<[string, string]> = [
            ['CREACION', 'registroEtiqueta'],
            ['CAMBIO_ESTADO_PROCEDIMIENTO', 'procedimiento'],
            ['CAMBIO_ROL', 'rolAnterior'],
            ['CAMBIO_ROL', 'rolNuevo'],
            ['FALLO_ENVIO_CORREO', 'motivo'],
        ];
        const SENSIBLES = [
            '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA',
            'hash $argon2i$v=19$m=8,t=1,p=1$a$b',
            'rechazado $2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
            'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.firma_abc-123',
            'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.',
            '550 rechazado: ana@ejemplo.com',
            'a@b.co',
        ];

        it.each(CAMPOS_LIBRES)('%s rechaza datos sensibles en %s', (accion, campo) => {
            for (const texto of SENSIBLES) {
                expect(isRejected(buildEntry(accion, { [campo]: texto }))).toBe(true);
            }
        });

        it('acepta un texto común con un «$» o una «@» sueltos', () => {
            for (const texto of ['Precio $50.000', 'Cobro de $ 20', 'Cambio @ taller', 'eyJ sin puntos', 'a.b.c']) {
                expect(isRejected(buildEntry('FALLO_ENVIO_CORREO', { motivo: texto }))).toBe(false);
            }
        });

        it.each([
            'Ajuste 10@1.5Nm',
            'Kit 2x@1.5 mm',
            'Torque 25@3.5',
            'Revisión (1@2.3)',
            'Mantenimiento 5000km@1.0',
            'Cobro $2b$ 10',
            'Precio $2a$',
            'Cambio de aceite 10W-40 @ 1.2 L',
            '$1.500 y $2.500.000',
            'Rol A.B.C',
        ])('acepta el texto legítimo de un taller «%s» como nombre de procedimiento y como motivo', (texto) => {
            expect(isRejected(buildEntry('CAMBIO_ESTADO_PROCEDIMIENTO', { procedimiento: texto }))).toBe(false);
            expect(isRejected(buildEntry('FALLO_ENVIO_CORREO', { motivo: texto }))).toBe(false);
        });

        it.each([
            ['un hash bcrypt completo', '$2b$12$' + 'a'.repeat(53)],
            ['un hash argon2d', 'x $argon2d$v=19$m=1,t=1,p=1$c2FsdA$aGFzaA'],
            ['un correo con un dominio de dos letras', 'fallo con a@b.co'],
            ['un JWT con prefijo pegado', 'tok_eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.firma'],
        ])('sigue rechazando %s', (_nombre, texto) => {
            expect(isRejected(buildEntry('FALLO_ENVIO_CORREO', { motivo: texto }))).toBe(true);
        });

        it.each([
            ['un correo sin arroba y un punto al final', 'x'.repeat(100_000) + '@' + 'y'.repeat(100_000)],
            ['un correo con muchas arrobas', 'a@'.repeat(100_000)],
            ['un JWT con muchos segmentos', 'eyJ.' + 'a.'.repeat(100_000)],
            ['una cabecera de JWT muy larga', 'eyJ' + 'a'.repeat(100_000)],
            ['una sola palabra larguísima', 'x'.repeat(200_000)],
        ])('rechaza en menos de 200 ms un texto de más de 100 000 caracteres con %s', (_nombre, texto) => {
            const esquema = createAuditTextSchema({ max: 300 });
            const inicio = Date.now();

            expect(esquema.safeParse(texto).success).toBe(false);
            expect(Date.now() - inicio).toBeLessThan(200);
        });

        it('recorre sin lentitud un texto del largo máximo hecho para el retroceso de las expresiones', () => {
            const esquema = createAuditTextSchema({ max: 300 });
            const inicio = Date.now();

            expect(esquema.safeParse('x'.repeat(149) + '@' + 'y'.repeat(150)).success).toBe(true);
            expect(esquema.safeParse('eyJ.' + 'a.'.repeat(148)).success).toBe(true);
            expect(Date.now() - inicio).toBeLessThan(50);
        });
    });

    describe('caracteres no válidos en los textos libres', () => {
        it.each([
            ['un salto de línea', 'a\nb'],
            ['un carácter de control', 'a\u0000b'],
            ['un control de dirección', 'a‮b'],
            ['solo caracteres invisibles', '​​'],
        ])('rechazan %s', (_nombre, texto) => {
            expect(isRejected(buildEntry('FALLO_ENVIO_CORREO', { motivo: texto }))).toBe(true);
            expect(isRejected(buildEntry('CREACION', { registroEtiqueta: texto }))).toBe(true);
        });

        it('normalizan a NFC', () => {
            const resultado = entradaBitacoraSchema.parse(buildEntry('CAMBIO_ROL', { rolNuevo: 'Técnico' }));

            expect(resultado).toMatchObject({ rolNuevo: 'Técnico' });
        });
    });
});

describe('createAuditTextSchema', () => {
    it('lanza RangeError si el máximo no es un entero positivo', () => {
        expect(() => createAuditTextSchema({ max: 0 })).toThrow(RangeError);
        expect(() => createAuditTextSchema({ max: 1.5 })).toThrow(RangeError);
    });

    it('rechaza un correo aunque el texto quepa en el límite', () => {
        expect(createAuditTextSchema({ max: 50 }).safeParse('ana@ejemplo.com').success).toBe(false);
    });

    it('devuelve el texto saneado cuando no hay datos sensibles', () => {
        expect(createAuditTextSchema({ max: 50 }).parse('  Recepción  ')).toBe('Recepción');
    });
});
