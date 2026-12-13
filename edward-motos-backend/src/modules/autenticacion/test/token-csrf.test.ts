import { createHmac } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';

let createCsrfToken: typeof import('../token-csrf.js').createCsrfToken;
let verifyCsrfToken: typeof import('../token-csrf.js').verifyCsrfToken;
let SECRETO: string;

beforeAll(async () => {
    // env.ts solo exige que existan: estas pruebas no abren ninguna conexión
    process.env.DATABASE_URL ??= 'postgresql://usuario:clave@localhost:5433/edwar';
    process.env.MONGODB_URI ??= 'mongodb://localhost:27017/edwar?replicaSet=rs0';
    ({ createCsrfToken, verifyCsrfToken } = await import('../token-csrf.js'));
    ({
        env: { JWT_SECRET: SECRETO },
    } = await import('../../../config/env.js'));
});

/**
 * Fabrica un token anti-CSRF con una firma calculada con la clave y la etiqueta dadas, para simular a un
 * atacante o una clave rotada, sin pasar por `createCsrfToken`.
 *
 * @param secreto - Secreto con el que se deriva la clave del HMAC.
 * @param sesionId - Id de la sesión, como texto.
 * @param aleatorio - Parte aleatoria en base64url.
 * @param etiqueta - Etiqueta de derivación de la clave.
 * @returns El token completo.
 */
function forgeToken(secreto: string, sesionId: string, aleatorio: string, etiqueta = 'csrf'): string {
    const clave = createHmac('sha256', secreto).update(etiqueta).digest();
    const firma = createHmac('sha256', clave).update(`${sesionId}.${aleatorio}`).digest('base64url');
    return `${sesionId}.${aleatorio}.${firma}`;
}

const ALEATORIO = 'A'.repeat(43);
const ALFABETO_BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

describe('createCsrfToken', () => {
    it('crea un token que verifica y devuelve el id de su sesión', () => {
        expect(verifyCsrfToken(createCsrfToken(12))).toBe(12);
    });

    it('crea tokens distintos para la misma sesión, y los dos son válidos', () => {
        const uno = createCsrfToken(7);
        const dos = createCsrfToken(7);

        expect(uno).not.toBe(dos);
        expect(verifyCsrfToken(uno)).toBe(7);
        expect(verifyCsrfToken(dos)).toBe(7);
    });

    it('lleva tres partes y solo caracteres seguros para una cookie y un encabezado', () => {
        const token = createCsrfToken(34);

        expect(token).toMatch(/^34\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    });

    it('acepta el mayor id de sesión seguro', () => {
        expect(verifyCsrfToken(createCsrfToken(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
    });

    it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, 2 ** 62, Infinity])(
        'rechaza el id de sesión %s',
        (id) => {
            expect(() => createCsrfToken(id)).toThrow(RangeError);
        },
    );
});

describe('verifyCsrfToken', () => {
    it('acepta un token fabricado por fuera con la clave y la etiqueta correctas (el formato es estable)', () => {
        expect(verifyCsrfToken(forgeToken(SECRETO, '5', ALEATORIO))).toBe(5);
    });

    it('rechaza una firma calculada con otra clave (otro JWT_SECRET)', () => {
        expect(verifyCsrfToken(forgeToken('otra-clave-distinta-de-treinta-y-dos-caracteres', '5', ALEATORIO))).toBeNull();
    });

    it('rechaza una firma calculada con otra etiqueta: no basta con conocer JWT_SECRET sin la derivación', () => {
        expect(verifyCsrfToken(forgeToken(SECRETO, '5', ALEATORIO, 'otra'))).toBeNull();
    });

    it('rechaza una firma alterada en cualquiera de sus 43 posiciones, salvo las que no cambian ningún bit', () => {
        const [id, aleatorio, firma] = createCsrfToken(5).split('.') as [string, string, string];

        for (let posicion = 0; posicion < firma.length - 1; posicion += 1) {
            const cambiado = firma[posicion] === 'A' ? 'B' : 'A';
            const alterada = `${firma.slice(0, posicion)}${cambiado}${firma.slice(posicion + 1)}`;

            expect(verifyCsrfToken(`${id}.${aleatorio}.${alterada}`)).toBeNull();
        }
    });

    it('rechaza la firma con otra codificación del mismo valor: el último carácter solo aporta 4 de sus 6 bits', () => {
        const [id, aleatorio, firma] = createCsrfToken(5).split('.') as [string, string, string];
        const ultimo = firma.slice(-1);
        const grupo = ALFABETO_BASE64URL.indexOf(ultimo) >> 2;
        const equivalentes = [...ALFABETO_BASE64URL].filter((c, i) => i >> 2 === grupo && c !== ultimo);

        expect(equivalentes).toHaveLength(3);
        expect(verifyCsrfToken(`${id}.${aleatorio}.${firma}`)).toBe(5);
        for (const equivalente of equivalentes) {
            // Decodifican a los mismos 32 bytes, pero no son el texto que la API emitió
            expect(Buffer.from(`${firma.slice(0, -1)}${equivalente}`, 'base64url').equals(Buffer.from(firma, 'base64url'))).toBe(true);
            expect(verifyCsrfToken(`${id}.${aleatorio}.${firma.slice(0, -1)}${equivalente}`)).toBeNull();
        }
    });

    it('rechaza el id de sesión alterado con la misma firma (el token no se puede pasar a otra sesión)', () => {
        const [, aleatorio, firma] = createCsrfToken(5).split('.');

        expect(verifyCsrfToken(`6.${aleatorio}.${firma}`)).toBeNull();
    });

    it('rechaza la parte aleatoria alterada con la misma firma', () => {
        const [id, , firma] = createCsrfToken(5).split('.');

        expect(verifyCsrfToken(`${id}.${'B'.repeat(43)}.${firma}`)).toBeNull();
    });

    it.each([
        ['una parte de menos', () => createCsrfToken(5).split('.').slice(0, 2).join('.')],
        ['una parte de más', () => `${createCsrfToken(5)}.${ALEATORIO}`],
        ['partes vacías', () => '..'],
        ['el id vacío', () => `.${ALEATORIO}.${ALEATORIO}`],
        ['la firma vacía', () => `5.${ALEATORIO}.`],
        ['la firma más corta', () => `5.${ALEATORIO}.${'A'.repeat(42)}`],
        ['la firma más larga', () => `5.${ALEATORIO}.${'A'.repeat(44)}`],
        ['un id con ceros a la izquierda', () => forgeToken(SECRETO, '05', ALEATORIO)],
        ['un id con signo', () => forgeToken(SECRETO, '+5', ALEATORIO)],
        ['un id decimal', () => forgeToken(SECRETO, '5.5', ALEATORIO)],
        ['el id cero', () => forgeToken(SECRETO, '0', ALEATORIO)],
        ['un id negativo', () => forgeToken(SECRETO, '-5', ALEATORIO)],
        ['un id mayor que el entero seguro', () => forgeToken(SECRETO, '9007199254740993', ALEATORIO)],
        ['un id de más de 16 dígitos', () => forgeToken(SECRETO, '1'.repeat(17), ALEATORIO)],
        ['relleno base64 con signo igual', () => `${createCsrfToken(5)}=`],
        ['una coma, como la de un encabezado repetido', () => `${createCsrfToken(5)}, ${createCsrfToken(5)}`],
        ['espacios alrededor', () => ` ${createCsrfToken(5)} `],
        ['un salto de línea al final', () => `${createCsrfToken(5)}\n`],
        ['caracteres fuera del alfabeto', () => `5.${'ñ'.repeat(43)}.${ALEATORIO}`],
        ['un valor gigante', () => 'A'.repeat(10_000)],
        ['un token gigante', () => `5.${'A'.repeat(10_000)}.${ALEATORIO}`],
        ['texto vacío', () => ''],
    ])('rechaza %s', (_descripcion, fabricar) => {
        expect(verifyCsrfToken(fabricar())).toBeNull();
    });

    it.each([undefined, null, 5, true, {}, [], ['a.b.c'], Symbol('x'), () => 'a'])(
        'devuelve null, sin lanzar, con un valor que no es texto (%s)',
        (valor) => {
            expect(verifyCsrfToken(valor)).toBeNull();
        },
    );

    it('devuelve null y no lanza con un token cuyo id es un número válido pero sin firma coincidente', () => {
        expect(verifyCsrfToken(`5.${ALEATORIO}.${ALEATORIO}`)).toBeNull();
    });
});
