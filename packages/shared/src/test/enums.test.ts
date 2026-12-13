import { describe, expect, it } from 'vitest';
import {
    ACCIONES_BITACORA,
    ACCIONES_POR_MODULO_BITACORA,
    ACCIONES_POR_MODULO_PERMISO,
    ACCIONES_PERMISO,
    CLAVES_PERMISO,
    ESTADOS_ABIERTOS,
    ESTADOS_ORDEN,
    ESTADOS_PROCEDIMIENTO,
    ESTADOS_REGISTRO,
    MODULOS_BITACORA,
    MODULOS_PERMISO,
    MOMENTOS_EVIDENCIA,
    TIPOS_ARCHIVO,
    TIPOS_PROCEDIMIENTO,
    accionBitacoraSchema,
    accionPermisoSchema,
    buildPermissionKey,
    describeValue,
    clavePermisoSchema,
    isPermissionDefined,
    estadoAbiertoSchema,
    estadoOrdenSchema,
    estadoProcedimientoSchema,
    estadoRegistroSchema,
    moduloBitacoraSchema,
    moduloPermisoSchema,
    momentoEvidenciaSchema,
    tipoArchivoSchema,
    tipoProcedimientoSchema,
} from '../enums.js';

const ENUMS = [
    { nombre: 'estadoRegistro', valores: ESTADOS_REGISTRO, esquema: estadoRegistroSchema },
    { nombre: 'moduloPermiso', valores: MODULOS_PERMISO, esquema: moduloPermisoSchema },
    { nombre: 'accionPermiso', valores: ACCIONES_PERMISO, esquema: accionPermisoSchema },
    { nombre: 'estadoOrden', valores: ESTADOS_ORDEN, esquema: estadoOrdenSchema },
    { nombre: 'estadoAbierto', valores: ESTADOS_ABIERTOS, esquema: estadoAbiertoSchema },
    { nombre: 'estadoProcedimiento', valores: ESTADOS_PROCEDIMIENTO, esquema: estadoProcedimientoSchema },
    { nombre: 'tipoProcedimiento', valores: TIPOS_PROCEDIMIENTO, esquema: tipoProcedimientoSchema },
    { nombre: 'momentoEvidencia', valores: MOMENTOS_EVIDENCIA, esquema: momentoEvidenciaSchema },
    { nombre: 'tipoArchivo', valores: TIPOS_ARCHIVO, esquema: tipoArchivoSchema },
    { nombre: 'moduloBitacora', valores: MODULOS_BITACORA, esquema: moduloBitacoraSchema },
    { nombre: 'accionBitacora', valores: ACCIONES_BITACORA, esquema: accionBitacoraSchema },
];

describe.each(ENUMS)('ENUM $nombre', ({ valores, esquema }) => {
    it('acepta cada uno de sus valores', () => {
        for (const valor of valores) {
            expect(esquema.safeParse(valor).success).toBe(true);
        }
    });

    it('no tiene valores repetidos', () => {
        expect(new Set(valores).size).toBe(valores.length);
    });

    it('está congelado: no admite agregar ni cambiar valores en ejecución', () => {
        const mutable = valores as unknown as string[];
        const copia = [...valores];

        expect(Object.isFrozen(valores)).toBe(true);
        expect(() => mutable.push('HACK')).toThrow(TypeError);
        expect(() => {
            mutable[0] = 'HACK';
        }).toThrow(TypeError);
        expect([...valores]).toEqual(copia);
        expect(esquema.safeParse('HACK').success).toBe(false);
    });

    it('usa MAYÚSCULAS, guion bajo y ninguna tilde', () => {
        for (const valor of valores) {
            expect(valor).toMatch(/^[A-Z]+(_[A-Z]+)*$/);
        }
    });

    it.each([
        ['un valor desconocido', 'DESCONOCIDO'],
        ['el mismo valor en minúsculas', 'activo'],
        ['una cadena vacía', ''],
        ['un número', 1],
        ['null', null],
        ['undefined', undefined],
    ])('rechaza %s', (_descripcion, entrada) => {
        expect(esquema.safeParse(entrada).success).toBe(false);
    });
});

describe('valores fijos del dominio', () => {
    it('tiene los cinco estados de la orden de servicio', () => {
        expect(ESTADOS_ORDEN).toEqual(['RECIBIDA', 'EN_PROCESO', 'LISTA_PARA_ENTREGA', 'FINALIZADA', 'CANCELADA']);
    });

    it('los estados abiertos son los tres primeros y excluyen los definitivos', () => {
        expect(ESTADOS_ABIERTOS).toEqual(['RECIBIDA', 'EN_PROCESO', 'LISTA_PARA_ENTREGA']);
        expect(estadoAbiertoSchema.safeParse('FINALIZADA').success).toBe(false);
        expect(estadoAbiertoSchema.safeParse('CANCELADA').success).toBe(false);
    });

    it('tiene los tres estados de un procedimiento (RF50)', () => {
        expect(ESTADOS_PROCEDIMIENTO).toEqual(['SIN_REALIZAR', 'EN_PROCESO', 'FINALIZADO']);
    });

    it('tiene los nueve módulos y diez acciones de la matriz de permisos', () => {
        expect(MODULOS_PERMISO).toHaveLength(9);
        expect(ACCIONES_PERMISO).toHaveLength(10);
    });

    it('la bitácora registra las siete acciones de RNF16 en tres módulos', () => {
        expect(ACCIONES_BITACORA).toHaveLength(7);
        expect(MODULOS_BITACORA).toEqual(['ORDENES_SERVICIO', 'USUARIOS', 'ROLES']);
    });
});

describe('ACCIONES_POR_MODULO_BITACORA', () => {
    it('tiene una entrada por cada módulo de la bitácora y ninguna más', () => {
        expect(Object.keys(ACCIONES_POR_MODULO_BITACORA)).toEqual([...MODULOS_BITACORA]);
    });

    it('relaciona cada módulo con sus acciones de RNF16', () => {
        expect(ACCIONES_POR_MODULO_BITACORA).toEqual({
            ORDENES_SERVICIO: ['CAMBIO_ESTADO', 'CAMBIO_ESTADO_PROCEDIMIENTO'],
            USUARIOS: ['CAMBIO_ROL', 'FALLO_ENVIO_CORREO'],
            ROLES: ['CREACION', 'EDICION', 'ELIMINACION'],
        });
    });

    it('reparte las acciones de la bitácora sin dejar ninguna fuera ni repetirla', () => {
        const todas = Object.values(ACCIONES_POR_MODULO_BITACORA).flat();

        expect(todas).toHaveLength(ACCIONES_BITACORA.length);
        expect([...todas].sort()).toEqual([...ACCIONES_BITACORA].sort());
    });

    it('está congelada, igual que cada lista de acciones', () => {
        expect(Object.isFrozen(ACCIONES_POR_MODULO_BITACORA)).toBe(true);
        for (const acciones of Object.values(ACCIONES_POR_MODULO_BITACORA)) {
            expect(Object.isFrozen(acciones)).toBe(true);
        }
    });
});

describe('ACCIONES_POR_MODULO_PERMISO (Tabla 1 de la ERS)', () => {
    const pares = MODULOS_PERMISO.flatMap((modulo) =>
        ACCIONES_POR_MODULO_PERMISO[modulo].map((accion) => [modulo, accion] as const),
    );

    it('tiene una entrada por cada módulo, en el orden de MODULOS_PERMISO, y ninguna más', () => {
        expect(Object.keys(ACCIONES_POR_MODULO_PERMISO)).toEqual([...MODULOS_PERMISO]);
    });

    it('cada módulo tiene al menos una acción y ninguna repetida', () => {
        for (const modulo of MODULOS_PERMISO) {
            const acciones = ACCIONES_POR_MODULO_PERMISO[modulo];
            expect(acciones.length).toBeGreaterThan(0);
            expect(new Set(acciones).size).toBe(acciones.length);
        }
    });

    it('tiene 34 permisos sin repetir', () => {
        expect(pares).toHaveLength(34);
        expect(new Set(pares.map(([modulo, accion]) => `${modulo}:${accion}`)).size).toBe(34);
    });

    it('solo usa acciones declaradas, y cada acción declarada se usa en algún módulo', () => {
        const usadas = new Set(pares.map(([, accion]) => accion));

        expect([...usadas].sort()).toEqual([...ACCIONES_PERMISO].sort());
    });

    it('reparte los permisos por módulo como la ERS', () => {
        expect(ACCIONES_POR_MODULO_PERMISO.ORDENES_SERVICIO).toHaveLength(6);
        expect(ACCIONES_POR_MODULO_PERMISO.CLIENTES).toHaveLength(4);
        expect(ACCIONES_POR_MODULO_PERMISO.VEHICULOS).toEqual(['VER', 'CREAR', 'EDITAR', 'TRANSFERIR']);
        expect(ACCIONES_POR_MODULO_PERMISO.USUARIOS).toContain('RESTABLECER_CONTRASENA');
        expect(ACCIONES_POR_MODULO_PERMISO.ROLES).toContain('ELIMINAR');
        expect(ACCIONES_POR_MODULO_PERMISO.CONFIGURACION).toEqual(['VER', 'EDITAR']);
        expect(ACCIONES_POR_MODULO_PERMISO.BITACORA).toEqual(['VER']);
    });

    it('está congelada, igual que cada lista de acciones y las claves', () => {
        expect(Object.isFrozen(ACCIONES_POR_MODULO_PERMISO)).toBe(true);
        for (const acciones of Object.values(ACCIONES_POR_MODULO_PERMISO)) {
            expect(Object.isFrozen(acciones)).toBe(true);
        }
        expect(Object.isFrozen(CLAVES_PERMISO)).toBe(true);
        expect(() => (CLAVES_PERMISO as unknown as string[]).push('HACK')).toThrow(TypeError);
    });

    it('CLAVES_PERMISO tiene la clave de cada par, en el orden del catálogo', () => {
        expect(CLAVES_PERMISO).toEqual(pares.map(([modulo, accion]) => `${modulo}:${accion}`));
    });
});

describe('clavePermisoSchema', () => {
    it('acepta la clave de cada uno de los 34 permisos', () => {
        for (const clave of CLAVES_PERMISO) {
            expect(clavePermisoSchema.safeParse(clave).success).toBe(true);
        }
    });

    it.each([
        ['una pareja que el catálogo no tiene', 'BITACORA:CREAR'],
        ['la clave en minúsculas', 'bitacora:ver'],
        ['una acción vacía', 'CLIENTES:'],
        ['un módulo vacío', ':VER'],
        ['solo el módulo', 'CLIENTES'],
        ['la clave con espacios', ' CLIENTES:VER'],
        ['la clave con otro separador', 'CLIENTES.VER'],
        ['una clave heredada de Object.prototype', 'constructor'],
        ['__proto__ como módulo', '__proto__:VER'],
        ['un número', 1],
        ['null', null],
    ])('rechaza %s', (_descripcion, entrada) => {
        expect(clavePermisoSchema.safeParse(entrada).success).toBe(false);
    });
});

describe('isPermissionDefined', () => {
    it('acepta cada par del catálogo', () => {
        for (const modulo of MODULOS_PERMISO) {
            for (const accion of ACCIONES_POR_MODULO_PERMISO[modulo]) {
                expect(isPermissionDefined(modulo, accion)).toBe(true);
            }
        }
    });

    it.each([
        ['BITACORA', 'CREAR'],
        ['CONFIGURACION', 'INACTIVAR'],
        ['ORDENES_SERVICIO', 'ELIMINAR'],
        ['VEHICULOS', 'INACTIVAR'],
        ['clientes', 'VER'],
        ['CLIENTES', 'ver'],
        ['', ''],
        ['constructor', 'VER'],
        ['__proto__', 'VER'],
        ['toString', 'VER'],
        ['hasOwnProperty', 'length'],
        [undefined, 'VER'],
        ['CLIENTES', undefined],
        [null, null],
        [1, 2],
    ])('rechaza la pareja (%s, %s)', (modulo, accion) => {
        expect(isPermissionDefined(modulo, accion)).toBe(false);
    });
});

describe('buildPermissionKey', () => {
    it('arma la clave MODULO:ACCION', () => {
        expect(buildPermissionKey('CLIENTES', 'VER')).toBe('CLIENTES:VER');
        expect(buildPermissionKey('ORDENES_SERVICIO', 'CAMBIAR_ESTADO')).toBe('ORDENES_SERVICIO:CAMBIAR_ESTADO');
    });

    it('la clave de cada par del catálogo pasa el esquema', () => {
        for (const modulo of MODULOS_PERMISO) {
            for (const accion of ACCIONES_POR_MODULO_PERMISO[modulo]) {
                expect(clavePermisoSchema.safeParse(buildPermissionKey(modulo, accion)).success).toBe(true);
            }
        }
    });

    it('lanza RangeError con una pareja que el catálogo no tiene', () => {
        // @ts-expect-error BITACORA solo admite VER: el tipo ya lo impide, y el error se mantiene en ejecución
        expect(() => buildPermissionKey('BITACORA', 'CREAR')).toThrow(RangeError);
        // @ts-expect-error un módulo que no existe
        expect(() => buildPermissionKey('constructor', 'VER')).toThrow(RangeError);
    });
});

describe('describeValue y los valores imposibles de convertir a texto', () => {
    it('convierte los valores comunes como String', () => {
        expect(describeValue('x')).toBe('x');
        expect(describeValue(3)).toBe('3');
        expect(describeValue(undefined)).toBe('undefined');
        expect(describeValue(null)).toBe('null');
    });

    it('no lanza con un objeto sin prototipo ni con un toString que falla', () => {
        expect(describeValue(Object.create(null))).toBe('[valor no imprimible]');
        expect(
            describeValue({
                toString() {
                    throw new Error('no');
                },
            }),
        ).toBe('[valor no imprimible]');
    });

    it('buildPermissionKey lanza RangeError, no TypeError, con un objeto sin prototipo', () => {
        expect(() => buildPermissionKey('CLIENTES', Object.create(null) as never)).toThrow(RangeError);
        expect(() => buildPermissionKey(Object.create(null) as never, 'VER' as never)).toThrow(RangeError);
    });
});
