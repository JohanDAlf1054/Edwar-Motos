import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, serializeError } from '../logger.js';

/**
 * Crea un flujo que guarda en un arreglo lo que se escribe.
 *
 * @param salida - Arreglo donde se acumula el texto.
 * @returns El flujo de escritura.
 */
function collectInto(salida: string[]): Writable {
    return new Writable({
        /**
         * Guarda un fragmento escrito.
         *
         * @param chunk - Fragmento.
         * @param _codificacion - Codificación; no se usa.
         * @param listo - Indica que se terminó de procesar.
         */
        write(chunk: Buffer, _codificacion, listo) {
            salida.push(chunk.toString());
            listo();
        },
    });
}

describe('serializeError', () => {
    it('devuelve tipo y mensaje de un Error sin code, causa ni propiedades extra', () => {
        const resultado = serializeError(new Error('falló'));

        expect(resultado).toEqual({ type: 'Error', message: 'falló', stack: expect.stringContaining('falló') });
    });

    it('conserva code si es texto o número y lo ignora si es de otro tipo', () => {
        expect(serializeError(Object.assign(new Error('x'), { code: 'P2002' }))).toMatchObject({ code: 'P2002' });
        expect(serializeError(Object.assign(new Error('x'), { code: 11000 }))).toMatchObject({ code: 11000 });
        expect(serializeError(Object.assign(new Error('x'), { code: { datos: 1 } }))).not.toHaveProperty('code');
    });

    it('serializa la causa con los mismos campos y la corta a 3 niveles', () => {
        const error = new Error('nivel 0', {
            cause: new Error('nivel 1', { cause: new Error('nivel 2', { cause: new Error('nivel 3', { cause: new Error('nivel 4') }) }) }),
        });

        const resultado = serializeError(error);

        expect(resultado.cause?.message).toBe('nivel 1');
        expect(resultado.cause?.cause?.cause?.message).toBe('nivel 3');
        expect(resultado.cause?.cause?.cause?.cause).toBeUndefined();
    });

    it.each([
        { valor: 'cadena suelta', esperado: { type: 'string', message: 'cadena suelta' } },
        { valor: 42, esperado: { type: 'number', message: '42' } },
        { valor: null, esperado: { type: 'object', message: 'null' } },
        { valor: undefined, esperado: { type: 'undefined', message: 'undefined' } },
    ])('describe un valor que no es un Error: $valor', ({ valor, esperado }) => {
        expect(serializeError(valor)).toEqual(esperado);
    });
});

describe('createLogger', () => {
    it('escribe JSON con fecha ISO y nivel como texto, sin pid ni hostname', () => {
        const salida: string[] = [];

        createLogger(collectInto(salida)).info({ dato: 1 }, 'hola');

        const linea = JSON.parse(salida.join('')) as Record<string, unknown>;
        expect(linea).toMatchObject({ nivel: 'info', dato: 1, msg: 'hola' });
        expect(new Date(linea.time as string).toISOString()).toBe(linea.time);
        expect(linea).not.toHaveProperty('level');
        expect(linea).not.toHaveProperty('pid');
        expect(linea).not.toHaveProperty('hostname');
    });

    it('escribe un error con su tipo, mensaje, stack y code, y nada más', () => {
        const salida: string[] = [];
        const error = Object.assign(new TypeError('Key (correo)=(ana@ejemplo.com) already exists'), {
            code: '23505',
            config: { headers: { Authorization: 'Bearer TOKEN-SECRETO' } },
            detail: 'DETALLE-EXTRA',
        });

        createLogger(collectInto(salida)).error({ err: error }, 'falla');

        const { err } = JSON.parse(salida.join('')) as { err: Record<string, unknown> };
        expect(Object.keys(err).sort()).toEqual(['code', 'message', 'stack', 'type']);
        expect(err).toMatchObject({ type: 'TypeError', code: '23505' });
        expect(err.message).toContain('ana@ejemplo.com'); // se conserva a propósito
        expect(salida.join('')).not.toContain('TOKEN-SECRETO');
        expect(salida.join('')).not.toContain('DETALLE-EXTRA');
    });

    it('omite los registros por debajo del nivel pedido', () => {
        const salida: string[] = [];
        const logger = createLogger(collectInto(salida), 'warn');

        logger.info('no se escribe');
        logger.warn('sí se escribe');

        expect(salida.join('')).toContain('sí se escribe');
        expect(salida.join('')).not.toContain('no se escribe');
    });

    it('con nivel silent no escribe nada', () => {
        const salida: string[] = [];

        createLogger(collectInto(salida), 'silent').error('nada');

        expect(salida).toEqual([]);
    });
});
