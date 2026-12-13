import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkHealth } from '../health.js';

describe('checkHealth', () => {
    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('informa ok cuando los dos servicios responden y no registra nada', async () => {
        const informe = await checkHealth({ postgresql: async () => {}, mongodb: async () => {} });

        expect(informe).toEqual({ estado: 'ok', servicios: { postgresql: 'ok', mongodb: 'ok' } });
        expect(console.error).not.toHaveBeenCalled();
    });

    it('informa el servicio que falla y registra su error', async () => {
        const falla = new Error('conexión rechazada');

        const informe = await checkHealth({
            postgresql: async () => {},
            mongodb: () => Promise.reject(falla),
        });

        expect(informe).toEqual({ estado: 'error', servicios: { postgresql: 'ok', mongodb: 'error' } });
        expect(console.error).toHaveBeenCalledWith('Comprobación de salud fallida: mongodb', falla);
    });

    it('informa error si la comprobación lanza antes de devolver una promesa', async () => {
        const informe = await checkHealth({
            postgresql: () => {
                throw new Error('falla inmediata');
            },
            mongodb: async () => {},
        });

        expect(informe.servicios).toEqual({ postgresql: 'error', mongodb: 'ok' });
    });

    it('espera hasta 3 segundos por defecto y después informa error', async () => {
        vi.useFakeTimers();
        let terminado = false;
        const pendiente = checkHealth({
            postgresql: () => new Promise<void>(() => {}),
            mongodb: async () => {},
        }).finally(() => {
            terminado = true;
        });

        await vi.advanceTimersByTimeAsync(2999);
        expect(terminado).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        await expect(pendiente).resolves.toEqual({
            estado: 'error',
            servicios: { postgresql: 'error', mongodb: 'ok' },
        });
    });

    it('no deja temporizadores pendientes cuando los servicios responden', async () => {
        vi.useFakeTimers();

        await checkHealth({ postgresql: async () => {}, mongodb: async () => {} }, 50);

        expect(vi.getTimerCount()).toBe(0);
    });
});
