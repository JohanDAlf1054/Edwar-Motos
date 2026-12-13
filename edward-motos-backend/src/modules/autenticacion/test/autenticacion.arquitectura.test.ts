import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { listProductionSourceFiles, stripComments } from '../../../test-utils/codigo-fuente.js';

/** Único archivo de producción que puede usar la librería JWT (RNF01, HT-01). */
const ARCHIVO_PERMITIDO = 'modules/autenticacion/token-acceso.ts';

/** Librerías JWT que solo puede importar el archivo permitido: ahí viven el algoritmo fijo y la verificación. */
const PAQUETES_PROHIBIDOS = ['jose', 'jsonwebtoken', 'jws', 'jwa', 'njwt', 'fast-jwt'];

const RAIZ_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const CADENA = /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`/g;
/** `import(` o `require(` cuyo único argumento es un literal sin interpolación: la forma segura de analizar. */
const LLAMADA_CON_LITERAL = /^\s*(?:'[^'\\\n]*'|"[^"\\\n]*"|`[^`\\$]*`)\s*[,)]/;
const LLAMADA_DINAMICA = /\b(?:import|require)\s*\(/g;

/**
 * Busca en un código las formas de usar una librería JWT, directas o disfrazadas: una cadena que nombre el
 * paquete (o una ruta dentro de `node_modules`), `createRequire`, `import.meta.resolve` y un `import()` o
 * `require()` cuyo argumento no sea un literal simple, que no se puede saber a qué paquete apunta.
 *
 * @param codigo - Texto del archivo.
 * @returns Los motivos encontrados; vacío si no hay ninguno.
 */
function findJwtLibraryUsage(codigo: string): string[] {
    const limpio = stripComments(codigo);
    const motivos: string[] = [];

    for (const coincidencia of limpio.matchAll(CADENA)) {
        const texto = coincidencia[1] ?? coincidencia[2] ?? coincidencia[3] ?? '';
        const paquete = PAQUETES_PROHIBIDOS.find(
            (nombre) =>
                texto === nombre || texto.startsWith(`${nombre}/`) || texto.includes(`node_modules/${nombre}`),
        );
        if (paquete) {
            motivos.push(`nombra el paquete «${paquete}»`);
        }
    }
    if (/\bcreateRequire\b/.test(limpio)) {
        motivos.push('usa createRequire');
    }
    if (/\bimport\.meta\.resolve\b/.test(limpio)) {
        motivos.push('usa import.meta.resolve');
    }
    for (const llamada of limpio.matchAll(LLAMADA_DINAMICA)) {
        const resto = limpio.slice((llamada.index ?? 0) + llamada[0].length);
        if (!LLAMADA_CON_LITERAL.test(resto)) {
            motivos.push('importa con un argumento que no es un literal simple');
        }
    }
    return motivos;
}

/**
 * Busca los archivos de producción, distintos del permitido, que usan una librería JWT.
 *
 * @param raiz - Carpeta desde la que se busca (en el repositorio, `src/`).
 * @returns Una línea por archivo con sus motivos, por ejemplo `a/b.ts: nombra el paquete «jose»`.
 * @throws Si `raiz` o alguno de sus archivos no se puede leer.
 */
function findJwtLibraryViolations(raiz: string): string[] {
    return listProductionSourceFiles(raiz)
        .filter((archivo) => archivo !== ARCHIVO_PERMITIDO)
        .flatMap((archivo) => {
            const motivos = [...new Set(findJwtLibraryUsage(readFileSync(path.join(raiz, archivo), 'utf8')))];
            return motivos.length > 0 ? [`${archivo}: ${motivos.join(', ')}`] : [];
        });
}

describe('único punto de acceso a la librería JWT (RNF01)', () => {
    it('ningún archivo de producción de src/ usa una librería JWT, salvo token-acceso.ts', () => {
        expect(findJwtLibraryViolations(RAIZ_SRC)).toEqual([]);
    });

    it('token-acceso.ts sí usa jose: si dejara de hacerlo, la regla vigilaría un archivo equivocado', () => {
        const motivos = findJwtLibraryUsage(readFileSync(path.join(RAIZ_SRC, ARCHIVO_PERMITIDO), 'utf8'));

        expect(motivos).toContain('nombra el paquete «jose»');
    });

    describe('detección', () => {
        const temporales: string[] = [];

        afterEach(() => {
            for (const carpeta of temporales.splice(0)) {
                rmSync(carpeta, { recursive: true, force: true });
            }
        });

        /**
         * Crea una carpeta temporal con los archivos indicados.
         *
         * @param archivos - Mapa de ruta relativa (con `/`) a contenido.
         * @returns La carpeta raíz creada.
         */
        function createTree(archivos: Record<string, string>): string {
            const raiz = mkdtempSync(path.join(tmpdir(), 'arquitectura-jwt-'));
            temporales.push(raiz);
            for (const [ruta, contenido] of Object.entries(archivos)) {
                const destino = path.join(raiz, ...ruta.split('/'));
                mkdirSync(path.dirname(destino), { recursive: true });
                writeFileSync(destino, contenido);
            }
            return raiz;
        }

        it.each([
            ["import { jwtVerify } from 'jose';"],
            ['import * as jose from "jose";'],
            ["import type { JWTPayload } from 'jose';"],
            ["export { SignJWT } from 'jose';"],
            ["import 'jose';"],
            ["import { decodeJwt } from 'jose/jwt/decode';"],
            ["const jose = await import('jose');"],
            ["const jose = require('jose');"],
            ['const jose = await import(`jose`);'],
            ["import jwt from 'jsonwebtoken';"],
            ["import { verify } from 'fast-jwt';"],
            ["import * as a from '../../node_modules/jose/dist/webapi/index.js';"],
            ["const r = createRequire(import.meta.url);"],
            ["const ruta = import.meta.resolve('x');"],
            ["const n = 'x';\nawait import(n);"],
            ["await import('jo' + 'se');"],
            ['await import(`jo${"se"}`);'],
        ])('detecta %s en un archivo de producción', (codigo) => {
            const raiz = createTree({ 'http/otro.ts': codigo });

            expect(findJwtLibraryViolations(raiz)).toEqual([expect.stringMatching(/^http\/otro\.ts: /)]);
        });

        it('permite el archivo del token de acceso', () => {
            const raiz = createTree({ [ARCHIVO_PERMITIDO]: "import { jwtVerify } from 'jose';" });

            expect(findJwtLibraryViolations(raiz)).toEqual([]);
        });

        it('indica todos los archivos y los motivos, en cualquier carpeta', () => {
            const raiz = createTree({
                'a/uno.ts': "import { jwtVerify } from 'jose';",
                'b/c/dos.ts': "import jwt from 'jsonwebtoken';\nconst r = createRequire(import.meta.url);",
                'b/c/limpio.ts': "import { x } from './dos.js';",
            });

            expect(findJwtLibraryViolations(raiz)).toEqual([
                'a/uno.ts: nombra el paquete «jose»',
                'b/c/dos.ts: nombra el paquete «jsonwebtoken», usa createRequire',
            ]);
        });

        it('exime los archivos de prueba y el código generado de la raíz', () => {
            const raiz = createTree({
                'modules/autenticacion/token-acceso.test.ts': "import { SignJWT } from 'jose';",
                'http/otro.ataque.test.ts': "import { SignJWT } from 'jose';",
                'generated/prisma/client.ts': "import { SignJWT } from 'jose';",
            });

            expect(findJwtLibraryViolations(raiz)).toEqual([]);
        });

        it('no marca un comentario que cite una importación', () => {
            const raiz = createTree({
                'a.ts': ["// import { jwtVerify } from 'jose';", "/** Ejemplo: `require('jose')`. */", 'export const x = 1;'].join(
                    '\n',
                ),
            });

            expect(findJwtLibraryViolations(raiz)).toEqual([]);
        });

        it('no marca paquetes con un nombre parecido ni importaciones dinámicas con literal', () => {
            const raiz = createTree({
                'a.ts': "import { x } from 'jose-extra';",
                'b.ts': "import { x } from './jose.js';",
                'c.ts': "const { connectMongo } = await import('../db/mongo.js');",
                'd.ts': "export const joseph = 'jose-maria';",
            });

            expect(findJwtLibraryViolations(raiz)).toEqual([]);
        });
    });
});

/** Carpeta de producción que puede entregar y borrar cookies: los atributos de seguridad se fijan en un solo lugar (HT-11). */
const CARPETA_DE_COOKIES = 'modules/autenticacion/';

/**
 * Busca en un código las formas de entregar o borrar una cookie: `res.cookie(`, `res.clearCookie(`, cualquier
 * mención al encabezado `Set-Cookie` y `writeHead(`, que también puede escribir encabezados. Reconoce también
 * `res.cookie?.(`, `res.cookie.call(`, `.apply(`, `.bind(` y `res['cookie'](`. Límites: un `//` dentro de un literal
 * de expresión regular lo toma `stripComments` por un comentario y borra el resto de la línea, y no ve un nombre
 * calculado (`res[nombre]`, `'Set-' + 'Cookie'`).
 *
 * @param codigo - Texto del archivo.
 * @returns Los motivos encontrados; vacío si no hay ninguno.
 */
function findCookieEmission(codigo: string): string[] {
    const limpio = stripComments(codigo);
    const motivos: string[] = [];

    if (/\.\s*cookie\s*(?:\?\.\s*)?\(|\.\s*cookie\s*\.\s*(?:call|apply|bind)\b|\[\s*['"`]cookie['"`]\s*\]/.test(limpio)) {
        motivos.push('llama a .cookie(');
    }
    if (/\.\s*clearCookie\s*(?:\?\.\s*)?\(|\.\s*clearCookie\s*\.\s*(?:call|apply|bind)\b|\[\s*['"`]clearCookie['"`]\s*\]/.test(limpio)) {
        motivos.push('llama a .clearCookie(');
    }
    if (/set-cookie/i.test(limpio)) {
        motivos.push('nombra el encabezado Set-Cookie');
    }
    if (/\.\s*writeHead\s*\(/.test(limpio)) {
        motivos.push('llama a .writeHead(');
    }
    return motivos;
}

/**
 * Busca los archivos de producción, fuera del módulo de autenticación, que entregan o borran cookies.
 *
 * @param raiz - Carpeta desde la que se busca (en el repositorio, `src/`).
 * @returns Una línea por archivo con sus motivos.
 * @throws Si `raiz` o alguno de sus archivos no se puede leer.
 */
function findCookieEmissionViolations(raiz: string): string[] {
    return listProductionSourceFiles(raiz)
        .filter((archivo) => !archivo.startsWith(CARPETA_DE_COOKIES))
        .flatMap((archivo) => {
            const motivos = findCookieEmission(readFileSync(path.join(raiz, archivo), 'utf8'));
            return motivos.length > 0 ? [`${archivo}: ${motivos.join(', ')}`] : [];
        });
}

describe('único punto que entrega y borra cookies (RNF11, HT-11)', () => {
    it('ningún archivo de producción de src/ fuera de modules/autenticacion/ entrega o borra cookies', () => {
        expect(findCookieEmissionViolations(RAIZ_SRC)).toEqual([]);
    });

    it('cookies-sesion.ts sí entrega y borra cookies: si dejara de hacerlo, la regla vigilaría un archivo equivocado', () => {
        const motivos = findCookieEmission(readFileSync(path.join(RAIZ_SRC, CARPETA_DE_COOKIES, 'cookies-sesion.ts'), 'utf8'));

        expect(motivos).toEqual(['llama a .cookie(', 'llama a .clearCookie(']);
    });

    describe('detección', () => {
        const temporales: string[] = [];

        afterEach(() => {
            for (const carpeta of temporales.splice(0)) {
                rmSync(carpeta, { recursive: true, force: true });
            }
        });

        /**
         * Crea una carpeta temporal con los archivos indicados.
         *
         * @param archivos - Mapa de ruta relativa (con `/`) a contenido.
         * @returns La carpeta raíz creada.
         */
        function createTree(archivos: Record<string, string>): string {
            const raiz = mkdtempSync(path.join(tmpdir(), 'arquitectura-cookies-'));
            temporales.push(raiz);
            for (const [ruta, contenido] of Object.entries(archivos)) {
                const destino = path.join(raiz, ...ruta.split('/'));
                mkdirSync(path.dirname(destino), { recursive: true });
                writeFileSync(destino, contenido);
            }
            return raiz;
        }

        it.each([
            ["res.cookie('x', 'y');"],
            ["res . cookie ('x', 'y');"],
            ["response.clearCookie('x');"],
            ["res.setHeader('Set-Cookie', 'x=y');"],
            ["res.append('set-cookie', 'x=y');"],
            ["res.set({ 'SET-COOKIE': 'x=y' });"],
            ["res.writeHead(200, { a: 'b' });"],
            ["res['cookie']('x', 'y');"],
            ['res[`cookie`]("x", "y");'],
            ["res.cookie?.('x', 'y');"],
            ["res.cookie.call(res, 'x', 'y');"],
            ["res.cookie.apply(res, ['x', 'y']);"],
            ["const f = res.cookie.bind(res);"],
            ["res['clearCookie']('x');"],
            ["res.clearCookie?.('x');"],
            ["res.clearCookie.call(res, 'x');"],
        ])('detecta %s fuera del módulo de autenticación', (codigo) => {
            const raiz = createTree({ 'http/otro.ts': codigo });

            expect(findCookieEmissionViolations(raiz)).toEqual([expect.stringMatching(/^http\/otro\.ts: /)]);
        });

        it('permite entregar y borrar cookies dentro del módulo de autenticación, a cualquier profundidad', () => {
            const raiz = createTree({
                'modules/autenticacion/cookies.ts': "res.cookie('x', 'y');",
                'modules/autenticacion/sub/mas.ts': "res.clearCookie('x');",
            });

            expect(findCookieEmissionViolations(raiz)).toEqual([]);
        });

        it('no deja pasar una carpeta que solo empieza igual que la del módulo', () => {
            const raiz = createTree({ 'modules/autenticacion-extra/a.ts': "res.cookie('x', 'y');" });

            expect(findCookieEmissionViolations(raiz)).toEqual([expect.stringMatching(/^modules\/autenticacion-extra\/a\.ts: /)]);
        });

        it('indica todos los archivos y los motivos', () => {
            const raiz = createTree({
                'a/uno.ts': "res.cookie('x', 'y');",
                'b/dos.ts': "res.clearCookie('x');\nres.setHeader('Set-Cookie', 'z');",
                'b/limpio.ts': "res.json({ cookie: 1 });",
            });

            expect(findCookieEmissionViolations(raiz)).toEqual([
                'a/uno.ts: llama a .cookie(',
                'b/dos.ts: llama a .clearCookie(, nombra el encabezado Set-Cookie',
            ]);
        });

        it('exime los archivos de prueba y el código generado', () => {
            const raiz = createTree({
                'http/otro.test.ts': "res.cookie('x', 'y');",
                'http/otro.ataque.test.ts': "res.cookie('x', 'y');",
                'generated/prisma/client.ts': "res.cookie('x', 'y');",
            });

            expect(findCookieEmissionViolations(raiz)).toEqual([]);
        });

        it('no marca un comentario que cite una llamada, ni usos que no son de cookies', () => {
            const raiz = createTree({
                'a.ts': ["// res.cookie('x', 'y');", "/** Ejemplo: `res.clearCookie('x')`. */", 'export const x = 1;'].join('\n'),
                'b.ts': "const { cookie } = req.headers; req.cookies;",
                'c.ts': "export const COOKIE_TOKEN_ACCESO = 'token_acceso';",
                'd.ts': "const valor = req.headers.cookie; const m = mapa['cookies']; res.json({ cookie: 1 });",
            });

            expect(findCookieEmissionViolations(raiz)).toEqual([]);
        });
    });
});
