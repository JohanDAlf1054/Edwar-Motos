import { ESTADO_HTTP_POR_CODIGO, type CodigoError, type ErrorCampo } from '@edwar-motos/shared';

/**
 * Error previsto de la API. El manejador de errores lo convierte en una respuesta con el formato
 * uniforme `{ codigo, mensaje, errores? }`; cualquier otro error se responde como 500 genérico.
 */
export class ApiError extends Error {
    readonly codigo: CodigoError;
    readonly estado: number;
    readonly errores?: ErrorCampo[];

    /**
     * Crea un error de la API.
     *
     * @param codigo - Código del error; define el estado HTTP con el que se responde.
     * @param mensaje - Texto para quien consume la API. No debe incluir detalles internos.
     * @param errores - Errores por campo; obligatorios con `VALIDACION` y no admitidos con los demás códigos.
     * @throws {TypeError} Si `VALIDACION` no trae al menos un error de campo, o si otro código los trae.
     */
    constructor(codigo: CodigoError, mensaje: string, errores?: ErrorCampo[]) {
        super(mensaje);
        const conErrores = errores !== undefined;

        if (codigo === 'VALIDACION' && (!conErrores || errores.length === 0)) {
            throw new TypeError('Un error VALIDACION necesita al menos un error de campo');
        }
        if (codigo !== 'VALIDACION' && conErrores) {
            throw new TypeError(`Un error ${codigo} no admite la lista de errores de campo`);
        }

        this.name = 'ApiError';
        this.codigo = codigo;
        this.estado = ESTADO_HTTP_POR_CODIGO[codigo];
        if (conErrores) {
            this.errores = errores;
        }
    }
}
