import { ACCIONES_PERMISO, ESTADOS_REGISTRO, MODULOS_PERMISO } from '@edwar-motos/shared';
import { describe, expect, it } from 'vitest';
import { AccionPermiso, EstadoRegistro, ModuloPermiso } from '../../generated/prisma/enums.js';

// `schema.prisma` no puede importar el paquete compartido: estas pruebas avisan si los ENUM de
// PostgreSQL y los de @edwar-motos/shared dejan de coincidir.
describe('ENUM compartidos frente a los de PostgreSQL', () => {
    it.each([
        ['EstadoRegistro', ESTADOS_REGISTRO, EstadoRegistro],
        ['ModuloPermiso', MODULOS_PERMISO, ModuloPermiso],
        ['AccionPermiso', ACCIONES_PERMISO, AccionPermiso],
    ])('%s tiene los mismos valores, en el mismo orden', (_nombre, compartido, prisma) => {
        expect([...compartido]).toEqual(Object.values(prisma));
    });
});
