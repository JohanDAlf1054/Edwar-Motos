import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { isValidId } from './token-acceso.js';

/** Bytes aleatorios de cada token anti-CSRF: 256 bits, que en base64url ocupan 43 caracteres. */
const BYTES_ALEATORIOS = 32;

/**
 * Forma exacta de un token anti-CSRF: `<sesionId>.<aleatorio>.<firma>`. El id es un entero positivo de hasta
 * 16 dígitos (el máximo entero seguro) y las otras dos partes son base64url de 32 bytes (43 caracteres). Fija
 * el alfabeto y la longitud antes de calcular nada, de modo que un valor ilegible o gigante no cuesta una firma.
 */
const FORMA_DEL_TOKEN = /^([1-9]\d{0,15})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;

/** Etiqueta con la que se deriva la clave del HMAC: la firma de un token anti-CSRF no vale para ninguna otra cosa. */
const ETIQUETA_DE_LA_CLAVE = 'csrf';

/**
 * Deriva la clave con la que se firma el token anti-CSRF a partir de `JWT_SECRET` y una etiqueta fija, para no
 * necesitar una variable de entorno nueva y para que esa clave no sea la misma con la que se firma el JWT.
 *
 * @returns La clave de 32 bytes.
 */
function getCsrfKey(): Buffer {
    return createHmac('sha256', env.JWT_SECRET).update(ETIQUETA_DE_LA_CLAVE).digest();
}

/**
 * Calcula la firma de un token anti-CSRF.
 *
 * @param sesionId - Id de la sesión, tal como va escrito en el token.
 * @param aleatorio - Parte aleatoria, en base64url.
 * @returns Los 32 bytes de la firma HMAC-SHA256 (quien la escribe en un token la codifica en base64url).
 */
function signCsrfParts(sesionId: string, aleatorio: string): Buffer {
    return createHmac('sha256', getCsrfKey()).update(`${sesionId}.${aleatorio}`).digest();
}

/**
 * Crea el token anti-CSRF de una sesión: su id, 32 bytes aleatorios y la firma HMAC de ambos. Es un valor que
 * la web lee de su cookie y devuelve en un encabezado; la firma impide fabricarlo y el id lo ata a la sesión.
 * No vence por sí mismo: dura lo que la cookie, es decir, lo que dure la sesión.
 *
 * @param sesionId - Id de la sesión a la que pertenece el token.
 * @returns El token, que solo tiene caracteres de base64url, dígitos y puntos.
 * @throws {RangeError} Si `sesionId` no es un entero positivo seguro: un token así nunca se aceptaría.
 */
export function createCsrfToken(sesionId: number): string {
    if (!isValidId(sesionId)) {
        throw new RangeError('El id de la sesión debe ser un entero positivo seguro');
    }
    const id = String(sesionId);
    const aleatorio = randomBytes(BYTES_ALEATORIOS).toString('base64url');
    const firma = signCsrfParts(id, aleatorio).toString('base64url');
    return `${id}.${aleatorio}.${firma}`;
}

/**
 * Verifica un token anti-CSRF: que tenga la forma esperada, que su firma sea la codificación canónica en
 * base64url (el último carácter de 43 solo aporta 4 bits, y sin esta exigencia cuatro textos distintos
 * verificarían para el mismo token) y que coincida, comparada en tiempo constante. No comprueba que la sesión exista: eso lo decide quien la use.
 *
 * @param valor - Valor recibido de la cookie o del encabezado; puede ser cualquier cosa.
 * @returns El id de la sesión del token, o `null` si el valor no es un token válido (nunca lanza).
 */
export function verifyCsrfToken(valor: unknown): number | null {
    if (typeof valor !== 'string') {
        return null;
    }
    const partes = FORMA_DEL_TOKEN.exec(valor);
    if (!partes) {
        return null;
    }
    const [, id = '', aleatorio = '', firma = ''] = partes;
    const sesionId = Number(id);
    if (!isValidId(sesionId)) {
        return null;
    }

    const esperada = signCsrfParts(id, aleatorio);
    const recibida = Buffer.from(firma, 'base64url');
    if (recibida.toString('base64url') !== firma || recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) {
        return null;
    }
    return sesionId;
}
