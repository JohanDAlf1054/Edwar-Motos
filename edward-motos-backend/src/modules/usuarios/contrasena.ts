import { randomInt } from 'node:crypto';
import { UNIDADES_MAXIMAS_PARA_NORMALIZAR } from '@edwar-motos/shared';
import * as argon2 from 'argon2';

export const LONGITUD_CONTRASENA_TEMPORAL = 10; // RF10 y RF13

// Sin los caracteres que se confunden al copiar a mano (I, l, 1, O, 0)
const MAYUSCULAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MINUSCULAS = 'abcdefghijkmnopqrstuvwxyz';
const NUMEROS = '23456789';
const SIMBOLOS = '!@#$%*+-=?';

/**
 * Elige un carácter al azar con un generador criptográfico.
 *
 * @param alfabeto - Caracteres posibles; no puede estar vacío (aquí son constantes del módulo).
 * @returns Un carácter de `alfabeto`.
 */
function pickRandomCharacter(alfabeto: string): string {
    return alfabeto.charAt(randomInt(alfabeto.length));
}

/**
 * Genera una contraseña temporal de 10 caracteres que cumple RNF04: incluye al menos una
 * mayúscula, un número y un símbolo, además de una minúscula.
 *
 * @returns La contraseña en texto plano. No se guarda ni se registra: solo se entrega al usuario.
 */
export function generateTemporaryPassword(): string {
    const grupos = [MAYUSCULAS, MINUSCULAS, NUMEROS, SIMBOLOS];
    const todos = grupos.join('');
    const caracteres = grupos.map(pickRandomCharacter);
    while (caracteres.length < LONGITUD_CONTRASENA_TEMPORAL) {
        caracteres.push(pickRandomCharacter(todos));
    }

    // Fisher-Yates: sin mezclar, los primeros caracteres siempre serían del mismo grupo
    for (let i = caracteres.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [caracteres[i], caracteres[j]] = [caracteres[j]!, caracteres[i]!];
    }

    return caracteres.join('');
}

/**
 * Pone una contraseña en su forma Unicode compuesta (NFC) antes de pasarla a argon2, que compara bytes:
 * así «é» escrita como un carácter o como letra y tilde, según el teclado, da el mismo resultado. No
 * cambia nada más: mayúsculas, tildes y espacios siguen distinguiendo contraseñas.
 *
 * @param contrasena - Contraseña en texto plano.
 * @returns La contraseña en NFC.
 */
function normalizePassword(contrasena: string): string {
    return contrasena.normalize('NFC');
}

/**
 * Calcula el hash argon2id de una contraseña, con una sal aleatoria (RNF03). El hash es el de su forma
 * NFC (ver `normalizePassword`).
 *
 * @param contrasena - Contraseña en texto plano, ya validada.
 * @returns El hash en formato PHC, que es lo que se guarda en `contrasenaHash`.
 * @throws {RangeError} Si supera `UNIDADES_MAXIMAS_PARA_NORMALIZAR`: `verifyPassword` no la aceptaría. Una
 * contraseña validada nunca llega a ese largo. El mensaje no incluye la contraseña.
 * @throws Si argon2 no puede reservar la memoria que necesita.
 */
export async function hashPassword(contrasena: string): Promise<string> {
    if (contrasena.length > UNIDADES_MAXIMAS_PARA_NORMALIZAR) {
        throw new RangeError('La contraseña es demasiado larga para calcular su hash.');
    }
    return argon2.hash(normalizePassword(contrasena), { type: argon2.argon2id });
}

/**
 * Formato PHC de un hash argon2id con la versión 19, que es la que produce `hashPassword`: tres
 * parámetros numéricos (se acotan aparte), sal de al menos 8 bytes (11 caracteres en base64) y
 * hash de al menos 4 bytes (6 caracteres).
 */
const FORMATO_HASH_ARGON2ID =
    /^\$argon2id\$v=19\$m=(\d{1,9}),t=(\d{1,9}),p=(\d{1,9})\$[A-Za-z0-9+/]{11,}\$[A-Za-z0-9+/]{6,}$/;

/**
 * Topes de lo que se acepta de un hash guardado, para que una fila alterada no haga que cada inicio
 * de sesión reserve gigabytes ni tarde segundos. Son el doble de la memoria (128 MiB), poco más del
 * triple de las pasadas (10) y el doble de los hilos (8) de `hashPassword`; si se suben los
 * parámetros de `hashPassword`, se suben también.
 */
const MEMORIA_MAXIMA_KIB = 131_072;
const PASADAS_MAXIMAS = 10;
const HILOS_MAXIMOS = 8;

/**
 * Indica si un hash guardado tiene el formato PHC de argon2id y parámetros que `argon2.verify`
 * acepta (memoria de al menos 8 KiB por hilo, al menos una pasada y un hilo), sin pasarse de los
 * topes de este módulo, para que una fila alterada no haga reservar memoria sin límite.
 *
 * @param hash - Valor guardado en `contrasenaHash`.
 * @returns `true` si se puede pasar a `argon2.verify` sin que rechace el formato.
 */
function isReadableArgon2idHash(hash: string): boolean {
    const partes = FORMATO_HASH_ARGON2ID.exec(hash);
    if (!partes) {
        return false;
    }
    const [memoria, pasadas, hilos] = [Number(partes[1]), Number(partes[2]), Number(partes[3])];
    return (
        hilos >= 1 &&
        hilos <= HILOS_MAXIMOS &&
        pasadas >= 1 &&
        pasadas <= PASADAS_MAXIMAS &&
        memoria >= 8 * hilos &&
        memoria <= MEMORIA_MAXIMA_KIB
    );
}

/**
 * Comprueba una contraseña contra su hash con la función de verificación del algoritmo, sin
 * descifrar nada (RNF03). Un hash vacío, truncado, de otro algoritmo o con parámetros imposibles
 * cuenta como «no coincide», sin lanzar: así el inicio de sesión responde igual ante cualquier
 * causa y no revela qué fila está dañada. La contraseña se compara en su forma NFC, la misma con la que
 * se guardó.
 *
 * @param hash - Hash guardado en `contrasenaHash`.
 * @param contrasena - Contraseña en texto plano que se quiere comprobar. Si no es un texto (el cuerpo
 * de una petición llega sin tipo), no coincide con nada, y tampoco si supera
 * `UNIDADES_MAXIMAS_PARA_NORMALIZAR`: no puede ser la de nadie, y normalizarla detendría la API.
 * @returns `true` si la contraseña corresponde al hash; `false` si no coincide, no es un texto, es
 * desmesurada o el hash es ilegible.
 * @throws Si argon2 falla con un hash legible, por ejemplo si no puede reservar la memoria que necesita.
 */
export async function verifyPassword(hash: string, contrasena: string): Promise<boolean> {
    if (
        typeof contrasena !== 'string' ||
        contrasena.length > UNIDADES_MAXIMAS_PARA_NORMALIZAR ||
        !isReadableArgon2idHash(hash)
    ) {
        return false;
    }
    return argon2.verify(hash, normalizePassword(contrasena));
}
