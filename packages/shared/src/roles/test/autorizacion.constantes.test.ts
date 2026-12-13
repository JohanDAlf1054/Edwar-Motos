import { describe, expect, it } from 'vitest';
import { CLAVES_PERMISO, MODULOS_PERMISO } from '../../enums.js';
import { MENSAJE_SIN_PERMISO } from '../autorizacion.constantes.js';

describe('MENSAJE_SIN_PERMISO', () => {
    it('tiene texto visible', () => {
        expect(MENSAJE_SIN_PERMISO.trim().length).toBeGreaterThan(0);
    });

    it('no nombra ningún módulo, acción ni clave de permiso', () => {
        const mensaje = MENSAJE_SIN_PERMISO.toUpperCase();

        for (const modulo of MODULOS_PERMISO) {
            expect(mensaje).not.toContain(modulo.replace(/_/g, ' '));
            expect(mensaje).not.toContain(modulo);
        }
        for (const clave of CLAVES_PERMISO) {
            expect(mensaje).not.toContain(clave);
        }
    });

    it.each(['rol', 'administrador', 'técnico', 'tecnico', 'falta', 'requiere'])(
        'no revela qué falta ni el rol: no contiene «%s»',
        (palabra) => {
            expect(MENSAJE_SIN_PERMISO.toLowerCase()).not.toContain(palabra);
        },
    );
});
