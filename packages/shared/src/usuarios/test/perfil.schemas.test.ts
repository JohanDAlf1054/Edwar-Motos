import { describe, expect, it } from 'vitest';
import { perfilPropioSchema } from '../perfil.schemas.js';

const PERFIL = {
    usuario: { id: 7, nombre: 'Ana Pérez', correo: 'ana@ejemplo.com', requiereCambioContrasena: false },
    rol: { id: 2, nombre: 'Técnico' },
    permisos: ['ORDENES_SERVICIO:VER', 'CLIENTES:VER'],
};

describe('perfilPropioSchema', () => {
    it('acepta un perfil completo', () => {
        const resultado = perfilPropioSchema.safeParse(PERFIL);

        expect(resultado.success).toBe(true);
        expect(resultado.data).toEqual(PERFIL);
    });

    it('acepta una lista de permisos vacía (un rol sin permisos)', () => {
        expect(perfilPropioSchema.safeParse({ ...PERFIL, permisos: [] }).success).toBe(true);
    });

    it('exige los ids como número: el texto de dígitos que acepta la entrada aquí es un contrato roto', () => {
        const conTexto = {
            ...PERFIL,
            usuario: { ...PERFIL.usuario, id: '7' },
            rol: { ...PERFIL.rol, id: '2' },
        };

        expect(perfilPropioSchema.safeParse(conTexto).success).toBe(false);
        expect(perfilPropioSchema.safeParse({ ...PERFIL, usuario: { ...PERFIL.usuario, id: '7' } }).success).toBe(false);
        expect(perfilPropioSchema.safeParse({ ...PERFIL, rol: { ...PERFIL.rol, id: '2' } }).success).toBe(false);
    });

    it('rechaza un permiso repetido, con un mensaje en español', () => {
        const resultado = perfilPropioSchema.safeParse({ ...PERFIL, permisos: ['CLIENTES:VER', 'CLIENTES:VER'] });

        expect(resultado.success).toBe(false);
        expect(resultado.error?.issues[0]?.message).toBe('Los permisos no pueden repetirse.');
    });

    it.each(['usuario', 'rol', 'permisos'] as const)('rechaza un perfil sin «%s»', (campo) => {
        const { [campo]: _omitido, ...sinCampo } = PERFIL;

        expect(perfilPropioSchema.safeParse(sinCampo).success).toBe(false);
    });

    it.each([
        ['cero', 0],
        ['negativo', -1],
        ['decimal', 1.5],
        ['texto no numérico', 'abc'],
        ['null', null],
        ['mayor que el entero seguro', Number.MAX_SAFE_INTEGER + 1],
    ])('rechaza un id de usuario o de rol %s', (_descripcion, id) => {
        expect(perfilPropioSchema.safeParse({ ...PERFIL, usuario: { ...PERFIL.usuario, id } }).success).toBe(false);
        expect(perfilPropioSchema.safeParse({ ...PERFIL, rol: { ...PERFIL.rol, id } }).success).toBe(false);
    });

    it.each([
        ['una pareja que no existe', 'BITACORA:CREAR'],
        ['en minúsculas', 'clientes:ver'],
        ['un texto cualquiera', 'ver clientes'],
        ['un número', 3],
    ])('rechaza un permiso con %s', (_descripcion, permiso) => {
        expect(perfilPropioSchema.safeParse({ ...PERFIL, permisos: ['CLIENTES:VER', permiso] }).success).toBe(false);
    });

    it('rechaza que requiereCambioContrasena no sea booleano', () => {
        const usuario = { ...PERFIL.usuario, requiereCambioContrasena: 'no' };

        expect(perfilPropioSchema.safeParse({ ...PERFIL, usuario }).success).toBe(false);
    });

    it('ignora un campo de más, para que agregarlo en la API no rompa una web anterior', () => {
        const resultado = perfilPropioSchema.safeParse({ ...PERFIL, nuevo: 1, usuario: { ...PERFIL.usuario, otro: 2 } });

        expect(resultado.success).toBe(true);
        expect(resultado.data).toEqual(PERFIL);
    });
});
