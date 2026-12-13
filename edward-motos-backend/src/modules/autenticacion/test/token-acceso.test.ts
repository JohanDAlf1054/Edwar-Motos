import { generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';

let signAccessToken: typeof import('../token-acceso.js').signAccessToken;
let verifyAccessToken: typeof import('../token-acceso.js').verifyAccessToken;
let InvalidAccessTokenError: typeof import('../token-acceso.js').InvalidAccessTokenError;
let DURACION_TOKEN_ACCESO_SEGUNDOS: number;
let CLAVE: Uint8Array;

const AHORA = new Date('2026-12-05T15:00:00.000Z');

beforeAll(async () => {
    // env.ts solo exige que existan: estas pruebas no abren ninguna conexión
    process.env.DATABASE_URL ??= 'postgresql://usuario:clave@localhost:5433/edwar';
    process.env.MONGODB_URI ??= 'mongodb://localhost:27017/edwar?replicaSet=rs0';
    ({ signAccessToken, verifyAccessToken, InvalidAccessTokenError, DURACION_TOKEN_ACCESO_SEGUNDOS } =
        await import('../token-acceso.js'));
    const { env } = await import('../../../config/env.js');
    CLAVE = new TextEncoder().encode(env.JWT_SECRET);
});

/**
 * Suma segundos a una fecha.
 *
 * @param fecha - Fecha base.
 * @param segundos - Segundos a sumar; pueden ser negativos.
 * @returns Una fecha nueva.
 */
function plusSeconds(fecha: Date, segundos: number): Date {
    return new Date(fecha.getTime() + segundos * 1000);
}

/**
 * Codifica un valor como JSON en base64url, la forma de las partes de un JWT.
 *
 * @param valor - Objeto a codificar.
 * @returns El texto base64url.
 */
function encodePart(valor: unknown): string {
    return Buffer.from(JSON.stringify(valor)).toString('base64url');
}

/**
 * Firma con `jose` un token con los claims dados, sin pasar por `signAccessToken`, para fabricar tokens
 * que la API nunca emitiría.
 *
 * @param claims - Claims propios; `sub` va aparte.
 * @param opciones - Algoritmo, clave, `sub`, emisión y vencimiento (epoch en segundos).
 * @returns El token firmado.
 */
async function signRaw(
    claims: Record<string, unknown>,
    opciones: {
        alg?: string;
        clave?: Uint8Array | CryptoKey;
        sub?: string | undefined;
        iat?: number | undefined;
        exp?: number | undefined;
    } = {},
): Promise<string> {
    const iat = 'iat' in opciones ? opciones.iat : Math.floor(AHORA.getTime() / 1000);
    const exp = 'exp' in opciones ? opciones.exp : (iat ?? 0) + DURACION_TOKEN_ACCESO_SEGUNDOS;
    const jwt = new SignJWT(claims).setProtectedHeader({ alg: opciones.alg ?? 'HS256' });
    if (opciones.sub !== undefined) {
        jwt.setSubject(opciones.sub);
    }
    if (iat !== undefined) {
        jwt.setIssuedAt(iat);
    }
    if (exp !== undefined) {
        jwt.setExpirationTime(exp);
    }
    return jwt.sign(opciones.clave ?? CLAVE);
}

describe('signAccessToken y verifyAccessToken', () => {
    it('ida y vuelta: el token verificado devuelve el usuario y la sesión como números', async () => {
        const token = await signAccessToken({ usuarioId: 7, sesionId: 12 }, AHORA);

        await expect(verifyAccessToken(token, plusSeconds(AHORA, 5))).resolves.toEqual({ usuarioId: 7, sesionId: 12 });
    });

    it('usa por defecto el momento actual', async () => {
        const token = await signAccessToken({ usuarioId: 1, sesionId: 1 });

        await expect(verifyAccessToken(token)).resolves.toEqual({ usuarioId: 1, sesionId: 1 });
    });

    it('el token solo lleva sub, sid, iat y exp, con 15 minutos de vigencia y sin rol ni permisos', async () => {
        const token = await signAccessToken({ usuarioId: 7, sesionId: 12 }, AHORA);
        const [cabecera, contenido] = token.split('.') as [string, string];

        const claims = JSON.parse(Buffer.from(contenido, 'base64url').toString()) as Record<string, unknown>;
        const emitidoEn = Math.floor(AHORA.getTime() / 1000);

        expect(JSON.parse(Buffer.from(cabecera, 'base64url').toString())).toEqual({ alg: 'HS256' });
        expect(claims).toEqual({ sub: '7', sid: 12, iat: emitidoEn, exp: emitidoEn + 900 });
        expect(DURACION_TOKEN_ACCESO_SEGUNDOS).toBe(900);
    });

    it('acepta un token a un segundo de vencer', async () => {
        const token = await signAccessToken({ usuarioId: 7, sesionId: 12 }, AHORA);

        await expect(verifyAccessToken(token, plusSeconds(AHORA, 899))).resolves.toEqual({ usuarioId: 7, sesionId: 12 });
    });

    it.each([900, 901, 3600])('rechaza un token de %i segundos (15 minutos o más)', async (segundos) => {
        const token = await signAccessToken({ usuarioId: 7, sesionId: 12 }, AHORA);

        await expect(verifyAccessToken(token, plusSeconds(AHORA, segundos))).rejects.toBeInstanceOf(
            InvalidAccessTokenError,
        );
    });

    it('rechaza un token firmado con otra clave', async () => {
        const token = await signRaw({ sid: 12 }, { sub: '7', clave: new TextEncoder().encode('otra-clave-'.repeat(4)) });

        await expect(verifyAccessToken(token, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it('rechaza un token cuyo contenido se alteró después de firmarse', async () => {
        const token = await signAccessToken({ usuarioId: 7, sesionId: 12 }, AHORA);
        const [cabecera, , firma] = token.split('.') as [string, string, string];
        const alterado = [
            cabecera,
            encodePart({ sub: '1', sid: 12, iat: AHORA.getTime() / 1000, exp: AHORA.getTime() / 1000 + 900 }),
            firma,
        ].join('.');

        await expect(verifyAccessToken(alterado, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it('rechaza un token sin firma (alg none), aunque su contenido sea válido', async () => {
        const iat = Math.floor(AHORA.getTime() / 1000);
        const sinFirma = `${encodePart({ alg: 'none', typ: 'JWT' })}.${encodePart({ sub: '7', sid: 12, iat, exp: iat + 900 })}.`;

        await expect(verifyAccessToken(sinFirma, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it('rechaza un token firmado con otro algoritmo HMAC (HS384)', async () => {
        const token = await signRaw({ sid: 12 }, { sub: '7', alg: 'HS384' });

        await expect(verifyAccessToken(token, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it('rechaza un token firmado con un algoritmo asimétrico', async () => {
        const { privateKey } = await generateKeyPair('ES256');
        const token = await signRaw({ sid: 12 }, { sub: '7', alg: 'ES256', clave: privateKey });

        await expect(verifyAccessToken(token, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it.each([
        ['una cadena vacía', ''],
        ['texto sin las tres partes', 'esto-no-es-un-token'],
        ['tres partes que no son base64 de un JWT', 'a.b.c'],
        ['puntos solos', '..'],
        ['un texto muy largo', 'x'.repeat(100_000)],
    ])('rechaza %s', async (_nombre, token) => {
        await expect(verifyAccessToken(token, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it.each([null, undefined, 123, {}, ['a.b.c']])('rechaza un valor que no es un texto (%j)', async (valor) => {
        await expect(verifyAccessToken(valor as unknown as string, AHORA)).rejects.toBeInstanceOf(
            InvalidAccessTokenError,
        );
    });

    it.each([
        ['no es numérico', 'abc'],
        ['es cero', '0'],
        ['es negativo', '-5'],
        ['es decimal', '1.5'],
        ['tiene ceros a la izquierda', '007'],
        ['trae espacios', ' 7'],
        ['usa notación científica', '1e3'],
        ['supera el entero seguro', '9007199254740993'],
        ['está vacío', ''],
    ])('rechaza un token cuyo sub %s', async (_nombre, sub) => {
        const token = await signRaw({ sid: 12 }, { sub });

        await expect(verifyAccessToken(token, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it('rechaza un token sin sub', async () => {
        const token = await signRaw({ sid: 12 }, { sub: undefined });

        await expect(verifyAccessToken(token, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it.each([
        ['falta', undefined],
        ['es un texto', '12'],
        ['es cero', 0],
        ['es negativo', -3],
        ['es decimal', 1.5],
        ['supera el entero seguro', 2 ** 60],
        ['es nulo', null],
    ])('rechaza un token cuyo sid %s', async (_nombre, sid) => {
        const token = await signRaw(sid === undefined ? {} : { sid }, { sub: '7' });

        await expect(verifyAccessToken(token, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it('rechaza un token que no trae vencimiento, porque nunca vencería', async () => {
        const token = await signRaw({ sid: 12 }, { sub: '7', exp: undefined });

        await expect(verifyAccessToken(token, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it('rechaza un token que no trae fecha de emisión', async () => {
        const token = await signRaw({ sid: 12 }, { sub: '7', iat: undefined, exp: Math.floor(AHORA.getTime() / 1000) + 900 });

        await expect(verifyAccessToken(token, AHORA)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    });

    it('rechaza un token con un vencimiento más lejano que los 15 minutos desde su emisión', async () => {
        const iat = Math.floor(AHORA.getTime() / 1000);
        const token = await signRaw({ sid: 12 }, { sub: '7', iat, exp: iat + 7 * 24 * 3600 });

        await expect(verifyAccessToken(token, plusSeconds(AHORA, 3600))).rejects.toBeInstanceOf(
            InvalidAccessTokenError,
        );
    });

    it('rechaza un token con fecha de emisión futura, aunque su vencimiento esté a 15 minutos de ella', async () => {
        const iat = Math.floor(AHORA.getTime() / 1000) + 3600;
        const token = await signRaw({ sid: 12 }, { sub: '7', iat, exp: iat + 900 });

        // Sin maxTokenAge, este token valdría durante 75 minutos: mucho más que los 15 de su vigencia
        await expect(verifyAccessToken(token, plusSeconds(AHORA, 1800))).rejects.toBeInstanceOf(
            InvalidAccessTokenError,
        );
    });

    it('conserva el error original solo en cause, no en el mensaje', async () => {
        const error = await verifyAccessToken('a.b.c', AHORA).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(InvalidAccessTokenError);
        expect((error as Error).message).toBe('El token no es válido');
        expect((error as Error).cause).toBeDefined();
    });
});

describe('signAccessToken: ids inválidos', () => {
    it.each([
        [0, 1],
        [-1, 1],
        [1, 0],
        [1.5, 1],
        [1, Number.NaN],
        [Number.MAX_SAFE_INTEGER + 1, 1],
        [1, Number.POSITIVE_INFINITY],
    ])('lanza RangeError con usuarioId %s y sesionId %s', async (usuarioId, sesionId) => {
        await expect(signAccessToken({ usuarioId, sesionId }, AHORA)).rejects.toBeInstanceOf(RangeError);
    });

    it('acepta el mayor entero seguro', async () => {
        const token = await signAccessToken({ usuarioId: Number.MAX_SAFE_INTEGER, sesionId: 1 }, AHORA);

        await expect(verifyAccessToken(token, AHORA)).resolves.toEqual({
            usuarioId: Number.MAX_SAFE_INTEGER,
            sesionId: 1,
        });
    });
});
