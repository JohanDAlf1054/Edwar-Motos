import { Writable } from 'node:stream';
import { createLogger } from '../logging/logger.js';

/**
 * Crea un logger real que guarda en memoria lo que escribe, para que las pruebas lo lean.
 *
 * @returns El logger, las líneas ya convertidas a objeto (`lineas`) y el texto crudo (`texto`).
 */
export function createCapturedLogger() {
    const crudo: string[] = [];
    const destino = new Writable({
        /**
         * Guarda cada fragmento escrito.
         *
         * @param chunk - Fragmento con una o más líneas JSON.
         * @param _codificacion - Codificación; no se usa.
         * @param listo - Llamada para indicar que se terminó de procesar.
         */
        write(chunk: Buffer, _codificacion, listo) {
            crudo.push(chunk.toString());
            listo();
        },
    });

    return {
        logger: createLogger(destino),
        /**
         * Líneas escritas hasta el momento.
         *
         * @returns Cada línea JSON convertida a objeto, en orden.
         */
        get lineas(): Record<string, unknown>[] {
            return crudo
                .join('')
                .split('\n')
                .filter((linea) => linea.trim() !== '')
                .map((linea) => JSON.parse(linea) as Record<string, unknown>);
        },
        /**
         * Todo lo escrito hasta el momento.
         *
         * @returns El texto crudo, sin interpretar.
         */
        get texto(): string {
            return crudo.join('');
        },
    };
}
