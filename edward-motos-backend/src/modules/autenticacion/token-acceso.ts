import { jwtVerify, SignJWT } from 'jose';
import { env } from '../../config/env.js';

/** Vigencia del token de acceso: 15 minutos (RNF01). La cookie de HT-11 y la renovación de HT-06 la reutilizan. */
export const DURACION_TOKEN_ACCESO_SEGUNDOS = 15 * 60;

/** Único algoritmo de firma admitido. Verificar con una lista cerrada impide `alg: none` y el cambio de algoritmo. */
const ALGORITMO = 'HS256';

/** Quién es el titular de un token de acceso: el usuario y la sesión que lo respalda. Nada más. */
export interface IdentidadToken {
    usuarioId: number;
    sesionId: number;
}

/**
 * Error de un token de acceso que no se puede aceptar: ausente de forma, de firma inválida, vencido, con
 * otro algoritmo o con un contenido que no corresponde a un token de acceso. El middleware lo convierte en el
 * 401 `NO_AUTENTICADO`, que no distingue la causa; esta queda solo en `cause`.
 */
export class InvalidAccessTokenError extends Error {
    /**
     * Crea el error.
     *
     * @param motivo - Texto interno para quien depura; nunca se envía al cliente.
     * @param cause - Error original (por ejemplo, el de la librería JWT), si lo hubo.
     */
    constructor(motivo: string, cause?: unknown) {
        super(motivo, cause === undefined ? undefined : { cause });
        this.name = 'InvalidAccessTokenError';
    }
}

/**
 * Obtiene la clave con la que se firma y se verifica el token, a partir de `JWT_SECRET`.
 *
 * @returns Los bytes UTF-8 de `JWT_SECRET`, que es el formato que `jose` pide para un secreto HMAC.
 */
function getSigningKey(): Uint8Array {
    return new TextEncoder().encode(env.JWT_SECRET);
}

/**
 * Indica si un valor es un id válido: un entero positivo que cabe sin pérdida en un `number`.
 *
 * @param valor - Valor a comprobar.
 * @returns `true` si es un entero seguro mayor que cero.
 */
export function isValidId(valor: unknown): valor is number {
    return typeof valor === 'number' && Number.isSafeInteger(valor) && valor > 0;
}

/**
 * Firma un token de acceso (JWT HS256) para una sesión. El token lleva solo el id del usuario (`sub`, como
 * texto, según el estándar), el de la sesión (`sid`), la fecha de emisión y la de vencimiento, 15 minutos
 * después. No lleva rol ni permisos: se leen de la base en cada petición (HT-18).
 *
 * @param identidad - Usuario y sesión a los que pertenece el token.
 * @param ahora - Momento de emisión; por defecto, el actual. Las pruebas lo fijan para simular el paso del tiempo.
 * @returns El token firmado.
 * @throws {RangeError} Si un id no es un entero positivo seguro: un token así nunca se aceptaría al verificarlo.
 */
export async function signAccessToken(identidad: IdentidadToken, ahora: Date = new Date()): Promise<string> {
    if (!isValidId(identidad.usuarioId) || !isValidId(identidad.sesionId)) {
        throw new RangeError('El id del usuario y el de la sesión deben ser enteros positivos seguros');
    }
    const emitidoEn = Math.floor(ahora.getTime() / 1000);

    return new SignJWT({ sid: identidad.sesionId })
        .setProtectedHeader({ alg: ALGORITMO })
        .setSubject(String(identidad.usuarioId))
        .setIssuedAt(emitidoEn)
        .setExpirationTime(emitidoEn + DURACION_TOKEN_ACCESO_SEGUNDOS)
        .sign(getSigningKey());
}

/**
 * Verifica un token de acceso: firma con `JWT_SECRET`, algoritmo HS256 (lista cerrada), vencimiento sin
 * tolerancia de reloj, que no tenga más de 15 minutos desde su emisión y que traiga `exp`, `iat`, `sub` y `sid`
 * válidos. No consulta la sesión: eso lo hace `requireAuth`.
 *
 * @param token - Valor de la cookie del token de acceso.
 * @param ahora - Momento con el que se compara el vencimiento; por defecto, el actual.
 * @returns El usuario y la sesión del token, como números.
 * @throws {InvalidAccessTokenError} Si el token no es un texto, está mal formado, su firma o su algoritmo no
 *   son los esperados, venció, o su contenido no es el de un token de acceso.
 */
export async function verifyAccessToken(token: string, ahora: Date = new Date()): Promise<IdentidadToken> {
    let payload;
    try {
        ({ payload } = await jwtVerify(token, getSigningKey(), {
            algorithms: [ALGORITMO],
            clockTolerance: 0,
            maxTokenAge: DURACION_TOKEN_ACCESO_SEGUNDOS,
            // Sin esta opción, jwtVerify acepta un token que no trae `exp`, es decir, uno que nunca vence
            requiredClaims: ['exp', 'iat', 'sub'],
            currentDate: ahora,
        }));
    } catch (error) {
        throw new InvalidAccessTokenError('El token no es válido', error);
    }

    const usuarioId = typeof payload.sub === 'string' && /^[1-9]\d*$/.test(payload.sub) ? Number(payload.sub) : NaN;
    const sesionId = payload.sid;
    if (!isValidId(usuarioId) || !isValidId(sesionId)) {
        throw new InvalidAccessTokenError('El token no trae un usuario y una sesión válidos');
    }
    return { usuarioId, sesionId };
}
