import { describe, expect, it } from 'vitest';
import { estadoServicioSchema, healthReportSchema } from '../health.js';

const INFORME_OK = { estado: 'ok', servicios: { postgresql: 'ok', mongodb: 'ok' } };
const INFORME_FALLO = { estado: 'error', servicios: { postgresql: 'ok', mongodb: 'error' } };

describe('estadoServicioSchema', () => {
    it.each(['ok', 'error'])('acepta «%s»', (estado) => {
        expect(estadoServicioSchema.parse(estado)).toBe(estado);
    });

    it.each(['OK', 'caido', '', null, undefined, 1, true])('rechaza %j', (valor) => {
        expect(estadoServicioSchema.safeParse(valor).success).toBe(false);
    });
});

describe('healthReportSchema', () => {
    it('acepta el informe con todos los servicios operativos', () => {
        expect(healthReportSchema.parse(INFORME_OK)).toEqual(INFORME_OK);
    });

    it('acepta el informe con un servicio caído', () => {
        expect(healthReportSchema.parse(INFORME_FALLO)).toEqual(INFORME_FALLO);
    });

    it('ignora una clave de más, para que un servicio nuevo de la API no rompa la web', () => {
        const informe = { ...INFORME_OK, servicios: { ...INFORME_OK.servicios, s3: 'ok' }, extra: 1 };

        expect(healthReportSchema.parse(informe)).toEqual(INFORME_OK);
    });

    it.each([
        ['sin estado general', { servicios: INFORME_OK.servicios }],
        ['sin servicios', { estado: 'ok' }],
        ['sin MongoDB', { estado: 'ok', servicios: { postgresql: 'ok' } }],
        ['con un estado de servicio desconocido', { estado: 'ok', servicios: { postgresql: 'ok', mongodb: 'caido' } }],
        ['con el estado general desconocido', { estado: 'degradado', servicios: INFORME_OK.servicios }],
        ['con servicios que no son un objeto', { estado: 'ok', servicios: 'ok' }],
        ['con un error de la API', { codigo: 'NO_ENCONTRADO', mensaje: 'No existe.' }],
        ['null', null],
        ['una lista', []],
        ['un texto', 'ok'],
    ])('rechaza un cuerpo %s', (_descripcion, cuerpo) => {
        expect(healthReportSchema.safeParse(cuerpo).success).toBe(false);
    });
});
