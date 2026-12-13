import express, { type Request, type Response } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCorsMiddleware } from '../cors.js';

const AUTORIZADO = 'https://app.ejemplo.com';

const atender = vi.fn((_req: Request, res: Response) => {
    res.json({ ok: true });
});

/**
 * Crea una aplicación mínima con CORS y una ruta que registra si llegó a ejecutarse.
 *
 * @returns La aplicación Express.
 */
function createCorsApp() {
    const app = express();
    app.use(...createCorsMiddleware(AUTORIZADO));
    app.all('/recurso', atender);
    return app;
}

/**
 * Nombres de las cabeceras CORS presentes en una respuesta.
 *
 * @param cabeceras - Cabeceras de la respuesta.
 * @returns Los nombres que empiezan por `access-control-`.
 */
function listCorsHeaders(cabeceras: Record<string, unknown>): string[] {
    return Object.keys(cabeceras).filter((nombre) => nombre.startsWith('access-control-'));
}

describe('createCorsMiddleware', () => {
    // Con llaves: si la función devolviera el simulacro, Vitest lo ejecutaría como limpieza
    beforeEach(() => {
        atender.mockClear();
    });

    it('da al origen autorizado el permiso con credenciales, nombrando el origen', async () => {
        const res = await request(createCorsApp()).get('/recurso').set('Origin', AUTORIZADO);

        expect(res.status).toBe(200);
        expect(res.headers['access-control-allow-origin']).toBe(AUTORIZADO);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
        expect(res.headers.vary).toBe('Origin');
        expect(atender).toHaveBeenCalledOnce();
    });

    it.each([
        ['otro sitio', 'https://otro-sitio.com'],
        ['otro protocolo', 'http://app.ejemplo.com'],
        ['otro puerto', 'https://app.ejemplo.com:8443'],
        ['un subdominio', 'https://mal.app.ejemplo.com'],
        ['el dominio padre', 'https://ejemplo.com'],
        ['un sufijo añadido', 'https://app.ejemplo.com.atacante.com'],
        ['la barra final', 'https://app.ejemplo.com/'],
        ['en mayúsculas', 'https://APP.EJEMPLO.COM'],
        ['el origen opaco', 'null'],
        ['un asterisco', '*'],
        ['vacío', ''],
    ])('no agrega ninguna cabecera CORS con %s, pero atiende la petición', async (_caso, origen) => {
        const res = await request(createCorsApp()).get('/recurso').set('Origin', origen);

        expect(res.status).toBe(200);
        expect(listCorsHeaders(res.headers)).toEqual([]);
        expect(res.headers.vary).toBe('Origin');
        expect(atender).toHaveBeenCalledOnce();
    });

    it('sin la cabecera Origin atiende la petición sin cabeceras CORS', async () => {
        const res = await request(createCorsApp()).get('/recurso');

        expect(res.status).toBe(200);
        expect(listCorsHeaders(res.headers)).toEqual([]);
        expect(res.headers.vary).toBe('Origin');
    });

    it('responde la consulta previa del origen autorizado con 204 y sin ejecutar la ruta', async () => {
        const res = await request(createCorsApp())
            .options('/recurso')
            .set('Origin', AUTORIZADO)
            .set('Access-Control-Request-Method', 'DELETE')
            .set('Access-Control-Request-Headers', 'content-type,x-csrf-token,x-inventado');

        expect(res.status).toBe(204);
        expect(res.headers['access-control-allow-origin']).toBe(AUTORIZADO);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
        expect(res.headers['access-control-allow-methods']).toBe('GET,HEAD,PUT,PATCH,POST,DELETE');
        // Lista fija: no devuelve el encabezado inventado que pide el navegador
        expect(res.headers['access-control-allow-headers']).toBe('Content-Type,x-csrf-token');
        expect(res.headers['access-control-max-age']).toBeUndefined();
        expect(atender).not.toHaveBeenCalled();
    });

    it('deja pasar la consulta previa de otro origen sin ninguna cabecera CORS', async () => {
        const res = await request(createCorsApp())
            .options('/recurso')
            .set('Origin', 'https://otro-sitio.com')
            .set('Access-Control-Request-Method', 'POST');

        expect(listCorsHeaders(res.headers)).toEqual([]);
        expect(atender).toHaveBeenCalledOnce();
    });
});
