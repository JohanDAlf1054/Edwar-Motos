import { CLAVES_PERMISO } from '@edwar-motos/shared';
import { describe, expect, it } from 'vitest';
import { AccionPermiso, ModuloPermiso } from '../../generated/prisma/enums.js';
import {
    isTechnicianDefaultPermission,
    listPermissions,
    MARCAS_INICIALES,
    ROLES_PREDETERMINADOS,
} from '../initial-data.js';

// Copia de la Tabla 1 de la ERS (sección 3.3): módulo y sus acciones
const TABLA_1_ERS = {
    ORDENES_SERVICIO: 'VER CREAR EDITAR CAMBIAR_ESTADO CANCELAR GESTIONAR_REPUESTOS',
    CLIENTES: 'VER CREAR EDITAR INACTIVAR',
    VEHICULOS: 'VER CREAR EDITAR TRANSFERIR',
    MARCAS: 'VER CREAR EDITAR INACTIVAR',
    PROCEDIMIENTOS: 'VER CREAR EDITAR INACTIVAR',
    USUARIOS: 'VER CREAR EDITAR INACTIVAR RESTABLECER_CONTRASENA',
    ROLES: 'VER CREAR EDITAR ELIMINAR',
    CONFIGURACION: 'VER EDITAR',
    BITACORA: 'VER',
};

describe('listPermissions', () => {
    it('enumera exactamente los 34 permisos de la Tabla 1 de la ERS', () => {
        const esperados = Object.entries(TABLA_1_ERS).flatMap(([modulo, acciones]) =>
            acciones.split(' ').map((accion) => `${modulo}:${accion}`),
        );

        expect(esperados).toHaveLength(34);
        expect(listPermissions().map((p) => `${p.modulo}:${p.accion}`)).toEqual(esperados);
    });

    it('coincide, en pares y en orden, con el catálogo de permisos de @edwar-motos/shared', () => {
        expect(listPermissions().map((p) => `${p.modulo}:${p.accion}`)).toEqual([...CLAVES_PERMISO]);
    });

    it('cubre todos los módulos y todas las acciones del esquema', () => {
        const permisos = listPermissions();

        expect(new Set(permisos.map((p) => p.modulo))).toEqual(new Set(Object.values(ModuloPermiso)));
        expect(new Set(permisos.map((p) => p.accion))).toEqual(new Set(Object.values(AccionPermiso)));
    });
});

describe('isTechnicianDefaultPermission', () => {
    it('da al Técnico 13 permisos: órdenes sin repuestos, clientes y vehículos', () => {
        const delTecnico = listPermissions()
            .filter(isTechnicianDefaultPermission)
            .map((p) => `${p.modulo}:${p.accion}`);

        expect(delTecnico).toEqual([
            'ORDENES_SERVICIO:VER',
            'ORDENES_SERVICIO:CREAR',
            'ORDENES_SERVICIO:EDITAR',
            'ORDENES_SERVICIO:CAMBIAR_ESTADO',
            'ORDENES_SERVICIO:CANCELAR',
            'CLIENTES:VER',
            'CLIENTES:CREAR',
            'CLIENTES:EDITAR',
            'CLIENTES:INACTIVAR',
            'VEHICULOS:VER',
            'VEHICULOS:CREAR',
            'VEHICULOS:EDITAR',
            'VEHICULOS:TRANSFERIR',
        ]);
    });
});

describe('ROLES_PREDETERMINADOS', () => {
    it('el Administrador incluye todos los permisos y el Técnico, solo los suyos', () => {
        const [administrador, tecnico] = ROLES_PREDETERMINADOS;

        expect(listPermissions().filter(administrador!.includesPermission)).toHaveLength(34);
        expect(listPermissions().filter(tecnico!.includesPermission)).toHaveLength(13);
        expect([administrador!.nombre, tecnico!.nombre]).toEqual(['Administrador', 'Técnico']);
        expect([administrador!.completarSiempre, tecnico!.completarSiempre]).toEqual([true, false]);
    });
});

describe('MARCAS_INICIALES', () => {
    it('tiene exactamente las 18 marcas de RF49, sin repetir al normalizarlas', () => {
        expect(MARCAS_INICIALES).toEqual([
            'Bajaj',
            'Suzuki',
            'AKT',
            'Honda',
            'Yamaha',
            'Hero',
            'TVS',
            'Victory',
            'Vento',
            'Bera',
            'SYM',
            'Fratelli',
            'Royal Enfield',
            'KTM',
            'Kymco',
            'Kawasaki',
            'Ducati',
            'BMW',
        ]);
        expect(MARCAS_INICIALES).toHaveLength(18);
        expect(new Set(MARCAS_INICIALES.map((nombre) => nombre.toLowerCase())).size).toBe(18);
    });
});
