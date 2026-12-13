import pino, { type DestinationStream, type Logger } from 'pino';

const PROFUNDIDAD_MAXIMA_CAUSA = 3;

/** Forma en que un error queda escrito en el registro. */
export type SerializedError = {
    type: string;
    message: string;
    stack?: string;
    code?: string | number;
    cause?: SerializedError;
};

/**
 * Convierte un error en lo único que se escribe de él en el registro: `type`, `message`, `stack`,
 * `code` (el de PostgreSQL o Prisma, por ejemplo) y su `cause`, que se serializa igual. Se descartan
 * las demás propiedades del error, porque los errores de librerías (HTTP, correo, almacenamiento)
 * suelen traer la petición que los causó, con sus cabeceras de autorización.
 *
 * El mensaje y el stack se conservan completos a propósito, para poder diagnosticar, aunque puedan
 * contener valores que envió el usuario.
 *
 * @param valor - Valor lanzado; no tiene por qué ser un `Error`.
 * @param profundidad - Cuántas causas anidadas se han recorrido; se corta en 3.
 * @returns El error reducido a esos campos.
 */
export function serializeError(valor: unknown, profundidad = 0): SerializedError {
    if (!(valor instanceof Error)) {
        return { type: typeof valor, message: String(valor) };
    }

    const { code } = valor as { code?: unknown };
    return {
        type: valor.name,
        message: valor.message,
        ...(valor.stack === undefined ? {} : { stack: valor.stack }),
        ...(typeof code === 'string' || typeof code === 'number' ? { code } : {}),
        ...(valor.cause !== undefined && profundidad < PROFUNDIDAD_MAXIMA_CAUSA
            ? { cause: serializeError(valor.cause, profundidad + 1) }
            : {}),
    };
}

/**
 * Crea un logger de pino que escribe una línea JSON por registro: fecha ISO, nivel como texto y
 * sin `pid` ni `hostname`. La propiedad `err` se escribe con `serializeError`.
 *
 * @param destino - Dónde se escribe; por defecto, la salida estándar. Las pruebas pasan un
 *   flujo propio para leer lo escrito.
 * @param nivel - Nivel mínimo que se registra; por defecto `info`.
 * @returns El logger.
 */
export function createLogger(destino?: DestinationStream, nivel = 'info'): Logger {
    return pino(
        {
            level: nivel,
            base: undefined,
            timestamp: pino.stdTimeFunctions.isoTime,
            formatters: { level: (etiqueta) => ({ nivel: etiqueta }) },
            serializers: { err: serializeError },
        },
        destino,
    );
}
