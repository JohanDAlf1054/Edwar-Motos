import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { listProductionSourceFiles, stripComments } from '../../../test-utils/codigo-fuente.js';

/** Único archivo de producción que puede usar un paquete de hash de contraseñas (RNF03, HT-03). */
const ARCHIVO_PERMITIDO = 'modules/usuarios/contrasena.ts';

/** Paquetes de hash de contraseñas que solo puede importar el archivo permitido. */
const PAQUETES_PROHIBIDOS = ['argon2', 'bcrypt', 'bcryptjs', '@node-rs/argon2', '@node-rs/bcrypt'];

const RAIZ_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const CADENA = /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`/g;
/** `import(` o `require(` cuyo único argumento es un literal sin interpolación: la forma segura de analizar. */
const LLAMADA_CON_LITERAL = /^\s*(?:'[^'\\\n]*'|"[^"\\\n]*"|`[^`\\$]*`)\s*[,)]/;
const LLAMADA_DINAMICA = /\b(?:import|require)\s*\(/g;

/**
 * Busca en un código las formas de usar un paquete de hash de contraseñas, directas o disfrazadas:
 * una cadena que nombre el paquete (o una ruta dentro de `node_modules`), `createRequire`,
 * `import.meta.resolve` y un `import()` o `require()` cuyo argumento no sea un literal simple, que no
 * se puede saber a qué paquete apunta.
 *
 * @param codigo - Texto del archivo.
 * @returns Los motivos encontrados; vacío si no hay ninguno.
 */
function findPasswordHashUsage(codigo: string): string[] {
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
 * Busca los archivos de producción, distintos del permitido, que usan un paquete de hash.
 *
 * @param raiz - Carpeta desde la que se busca (en el repositorio, `src/`).
 * @returns Una línea por archivo con sus motivos, por ejemplo `a/b.ts: nombra el paquete «argon2»`.
 * @throws Si `raiz` o alguno de sus archivos no se puede leer.
 */
function findPasswordHashViolations(raiz: string): string[] {
    return listProductionSourceFiles(raiz)
        .filter((archivo) => archivo !== ARCHIVO_PERMITIDO)
        .flatMap((archivo) => {
            const motivos = [...new Set(findPasswordHashUsage(readFileSync(path.join(raiz, archivo), 'utf8')))];
            return motivos.length > 0 ? [`${archivo}: ${motivos.join(', ')}`] : [];
        });
}

describe('único punto de acceso al algoritmo de hash (RNF03)', () => {
    it('ningún archivo de producción de src/ usa un paquete de hash, salvo contrasena.ts', () => {
        expect(findPasswordHashViolations(RAIZ_SRC)).toEqual([]);
    });

    it('contrasena.ts sí usa argon2: si dejara de hacerlo, la regla vigilaría un archivo equivocado', () => {
        const motivos = findPasswordHashUsage(readFileSync(path.join(RAIZ_SRC, ARCHIVO_PERMITIDO), 'utf8'));

        expect(motivos).toContain('nombra el paquete «argon2»');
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
            const raiz = mkdtempSync(path.join(tmpdir(), 'arquitectura-hash-'));
            temporales.push(raiz);
            for (const [ruta, contenido] of Object.entries(archivos)) {
                const destino = path.join(raiz, ...ruta.split('/'));
                mkdirSync(path.dirname(destino), { recursive: true });
                writeFileSync(destino, contenido);
            }
            return raiz;
        }

        it.each([
            ["import * as argon2 from 'argon2';"],
            ['import argon2 from "argon2";'],
            ["import { hash } from 'argon2';"],
            ["import type { Options } from 'argon2';"],
            ["export { hash } from 'argon2';"],
            ["import 'argon2';"],
            ["const argon2 = await import('argon2');"],
            ['const argon2 = await import(`argon2`);'],
            ["const argon2 = require('argon2');"],
            ['const argon2 = require(`argon2`);'],
            ["import { hash } from 'argon2/lib/index.js';"],
            ["import {\n  hash,\n} from\n  'argon2';"],
            ["import * as a from /* comentario */ 'argon2';"],
            ["const a = require /* comentario */ ('argon2');"],
            ["import bcrypt from 'bcrypt';"],
            ["import bcrypt from 'bcryptjs';"],
            ["import { hash } from '@node-rs/argon2';"],
            ["import { hash } from '@node-rs/bcrypt';"],
            ["import * as a from '../../node_modules/argon2/argon2.cjs';"],
            ["const a = createRequire(import.meta.url)('argon2');"],
            ["const r = createRequire(import.meta.url);"],
            ["const ruta = import.meta.resolve('x');"],
            ["const n = 'x';\nawait import(n);"],
            ["await import('arg' + 'on2');"],
            ['await import(`ar${"gon2"}`);'],
            ["const a = (0, require)('x')('y');\nrequire(nombre);"],
        ])('detecta %s en un archivo de producción', (codigo) => {
            const raiz = createTree({ 'servicios/otro.ts': codigo });

            expect(findPasswordHashViolations(raiz)).toEqual([expect.stringMatching(/^servicios\/otro\.ts: /)]);
        });

        it('revisa también .mts, .cts, .tsx y .js, y una carpeta «generated» que no es la de la raíz', () => {
            const codigo = "import * as argon2 from 'argon2';";
            const raiz = createTree({
                'a/uno.mts': codigo,
                'a/dos.cts': codigo,
                'a/tres.tsx': codigo,
                'a/cuatro.js': codigo,
                'modules/pagos/generated/cinco.ts': codigo,
            });

            expect(findPasswordHashViolations(raiz).map((linea) => linea.split(':')[0])).toEqual([
                'a/cuatro.js',
                'a/dos.cts',
                'a/tres.tsx',
                'a/uno.mts',
                'modules/pagos/generated/cinco.ts',
            ]);
        });

        it('indica todos los archivos y los motivos, en cualquier carpeta', () => {
            const raiz = createTree({
                'a/uno.ts': "import * as argon2 from 'argon2';",
                'b/c/dos.ts': "import bcrypt from 'bcrypt';\nconst r = createRequire(import.meta.url);",
                'b/c/limpio.ts': "import { x } from './dos.js';",
            });

            expect(findPasswordHashViolations(raiz)).toEqual([
                "a/uno.ts: nombra el paquete «argon2»",
                'b/c/dos.ts: nombra el paquete «bcrypt», usa createRequire',
            ]);
        });

        it('permite el archivo del módulo de contraseñas', () => {
            const raiz = createTree({ [ARCHIVO_PERMITIDO]: "import * as argon2 from 'argon2';" });

            expect(findPasswordHashViolations(raiz)).toEqual([]);
        });

        it('exime los archivos de prueba y el código generado de la raíz', () => {
            const raiz = createTree({
                'modules/usuarios/contrasena.test.ts': "import * as argon2 from 'argon2';",
                'seed/seed.ataque.test.ts': "import * as argon2 from 'argon2';",
                'seed/otra.test.mts': "import * as argon2 from 'argon2';",
                'generated/prisma/client.ts': "import * as argon2 from 'argon2';",
            });

            expect(findPasswordHashViolations(raiz)).toEqual([]);
        });

        it('no marca un comentario que cite una importación', () => {
            const raiz = createTree({
                'a.ts': [
                    "// import * as argon2 from 'argon2';",
                    "/** Ejemplo: `require('argon2')` y createRequire. */",
                    "/* import('argon2') */",
                    'export const x = 1;',
                ].join('\n'),
            });

            expect(findPasswordHashViolations(raiz)).toEqual([]);
        });

        it('no confunde una URL con comentario y sigue viendo una importación en la misma línea', () => {
            const raiz = createTree({ 'a.ts': "const url = 'http://x.com'; const a = require('argon2');" });

            expect(findPasswordHashViolations(raiz)).toEqual(['a.ts: nombra el paquete «argon2»']);
        });

        it('no marca paquetes con un nombre parecido, importaciones dinámicas con literal ni archivos que no son código', () => {
            const raiz = createTree({
                'a.ts': "import { x } from 'argon2-browser';",
                'b.ts': "import { x } from './argon2.js';",
                'c.ts': "import { x } from '@scope/argon2';",
                'd.ts': "const { connectMongo } = await import('../db/mongo.js');",
                'e.ts': "const bcryptRounds = 12; export const argon2Version = 'v19';",
                'README.md': "import * as argon2 from 'argon2';",
                'datos.json': '{"argon2": "^0.44.0"}',
            });

            expect(findPasswordHashViolations(raiz)).toEqual([]);
        });
    });
});
