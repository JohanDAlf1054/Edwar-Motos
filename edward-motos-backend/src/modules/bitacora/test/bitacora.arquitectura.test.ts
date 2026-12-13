import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { listProductionSourceFiles, stripComments } from '../../../test-utils/codigo-fuente.js';

/** Carpeta del módulo dentro de `src/`; sus archivos pueden usar sus propias piezas. */
const CARPETA_DEL_MODULO = 'modules/bitacora/';

const RAIZ_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Cadenas de un archivo: el especificador de un `import`, `export … from`, `import()` o `require()`. */
const CADENA = /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`/g;

/** Piezas internas del módulo: el modelo, el repositorio y el compositor del detalle. */
const PIEZA_INTERNA = /bitacora\.(?:model|repository|detalle)(?:\.[cm]?[tj]s)?$/;

/** El especificador es la carpeta del módulo o su `index`, que es la frontera pública. */
const FRONTERA_PUBLICA = /(?:^|\/)bitacora(?:\/index(?:\.[cm]?[tj]s)?)?$/;

/** Dentro de la carpeta del módulo, algo que no es su `index`. */
const DENTRO_DEL_MODULO = /(?:^|\/)modules\/bitacora\/|(?:^|\.\.\/|\.\/)bitacora\/(?!index(?:\.[cm]?[tj]s)?$)/;

/**
 * Uso del driver nativo sobre la colección, que se salta los hooks de solo escritura. Solo reconoce las
 * formas directas: no ve `mongoose.model('Bitacora').collection` ni `connection.collection(nombre)` con el
 * nombre en una variable. Es el límite aceptado del riesgo R-12 (Arquitectura, sección 11).
 */
const DRIVER_NATIVO = /\bBitacora\s*\.\s*collection\b|\.\s*collection\s*\(\s*['"`]bitacora['"`]/;

/**
 * Etapa de agregación que escribe en una colección (`$out`, `$merge`) o su atajo `.out(`. El hook del modelo
 * solo ve las agregaciones que salen de `Bitacora`: una de otro modelo con destino `bitacora` lo esquivaría,
 * así que ningún archivo ajeno al módulo las usa. Límite aceptado (R-12): no ve una etapa armada con un
 * nombre calculado (`'$' + 'out'`).
 */
const AGREGACION_QUE_ESCRIBE = /\$(?:out|merge)\b|\.\s*out\s*\(/;

/**
 * Busca en un código lo que un archivo ajeno al módulo de bitácora no puede hacer: importar una
 * pieza interna o un archivo de la carpeta que no sea su `index`, usar el driver nativo sobre la colección o
 * ejecutar una agregación que escribe.
 *
 * @param codigo - Texto del archivo.
 * @returns Los motivos encontrados; vacío si no hay ninguno.
 */
function findBitacoraViolations(codigo: string): string[] {
    const limpio = stripComments(codigo);
    const motivos: string[] = [];

    for (const coincidencia of limpio.matchAll(CADENA)) {
        const texto = coincidencia[1] ?? coincidencia[2] ?? coincidencia[3] ?? '';
        if (PIEZA_INTERNA.test(texto) || (DENTRO_DEL_MODULO.test(texto) && !FRONTERA_PUBLICA.test(texto))) {
            motivos.push(`importa «${texto}»`);
        }
    }
    if (DRIVER_NATIVO.test(limpio)) {
        motivos.push('usa el driver nativo sobre la colección bitacora');
    }
    if (AGREGACION_QUE_ESCRIBE.test(limpio)) {
        motivos.push('usa una agregación que escribe ($out, $merge), que podría apuntar a la bitácora');
    }
    return motivos;
}

/**
 * Busca los archivos de producción, ajenos al módulo de bitácora, que se saltan su frontera pública.
 *
 * @param raiz - Carpeta desde la que se busca (en el repositorio, `src/`).
 * @returns Una línea por archivo con sus motivos.
 * @throws Si `raiz` o alguno de sus archivos no se puede leer.
 */
function findViolationsOutsideModule(raiz: string): string[] {
    return listProductionSourceFiles(raiz)
        .filter((archivo) => !archivo.startsWith(CARPETA_DEL_MODULO))
        .flatMap((archivo) => {
            const motivos = [...new Set(findBitacoraViolations(readFileSync(path.join(raiz, archivo), 'utf8')))];
            return motivos.length > 0 ? [`${archivo}: ${motivos.join(', ')}`] : [];
        });
}

/**
 * Lista lo que exporta un archivo `index.ts`, separando valores y tipos.
 *
 * @param codigo - Texto del `index.ts`.
 * @returns Los nombres exportados como valor y los exportados solo como tipo, ordenados.
 */
function listExports(codigo: string): { valores: string[]; tipos: string[] } {
    const valores: string[] = [];
    const tipos: string[] = [];
    for (const coincidencia of stripComments(codigo).matchAll(/export\s+(type\s+)?\{([^}]*)\}/g)) {
        const nombres = (coincidencia[2] ?? '').split(',').map((nombre) => nombre.trim()).filter(Boolean);
        (coincidencia[1] ? tipos : valores).push(...nombres);
    }
    return { valores: valores.sort(), tipos: tipos.sort() };
}

describe('frontera pública del módulo de bitácora (HT-16)', () => {
    it('ningún archivo de producción ajeno al módulo importa sus piezas internas ni usa el driver nativo', () => {
        expect(findViolationsOutsideModule(RAIZ_SRC)).toEqual([]);
    });

    it('el módulo es el único que puede ejecutar una agregación que escribe', () => {
        const archivos = listProductionSourceFiles(path.join(RAIZ_SRC, 'modules', 'bitacora'));

        expect(archivos.filter((archivo) => AGREGACION_QUE_ESCRIBE.test(stripComments(readFileSync(path.join(RAIZ_SRC, 'modules', 'bitacora', archivo), 'utf8'))))).toEqual([
            'bitacora.model.ts',
        ]);
    });

    it('el index del módulo exporta solo el servicio y sus tipos', () => {
        const { valores, tipos } = listExports(readFileSync(path.join(RAIZ_SRC, 'modules', 'bitacora', 'index.ts'), 'utf8'));

        expect(valores).toEqual(['recordAuditEntry']);
        expect(tipos).toEqual(['OpcionesRegistroBitacora', 'RegistroBitacora']);
    });

    it('importar el index registra el modelo, para que connectMongo cree sus índices', async () => {
        await import('../index.js');

        expect(mongoose.modelNames()).toContain('Bitacora');
    });

    it('el módulo no tiene router, controlador ni ruta: no hay ninguna operación de escritura por la API', () => {
        const archivos = listProductionSourceFiles(path.join(RAIZ_SRC, 'modules', 'bitacora'));

        expect(archivos.filter((archivo) => /\.(?:routes|controller)\./.test(archivo))).toEqual([]);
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
            const raiz = mkdtempSync(path.join(tmpdir(), 'arquitectura-bitacora-'));
            temporales.push(raiz);
            for (const [ruta, contenido] of Object.entries(archivos)) {
                const destino = path.join(raiz, ...ruta.split('/'));
                mkdirSync(path.dirname(destino), { recursive: true });
                writeFileSync(destino, contenido);
            }
            return raiz;
        }

        it.each([
            ["import { Bitacora } from '../bitacora/bitacora.model.js';"],
            ["import { insertAuditEntry } from '../bitacora/bitacora.repository.js';"],
            ["import { buildAuditDetail } from '../bitacora/bitacora.detalle.js';"],
            ["import { recordAuditEntry } from '../bitacora/bitacora.service.js';"],
            ["import { Bitacora } from '../../modules/bitacora/bitacora.model.js';"],
            ["import { Bitacora } from '../bitacora/bitacora.model';"],
            ["export { Bitacora } from '../bitacora/bitacora.model.js';"],
            ["const m = await import('../bitacora/bitacora.model.js');"],
            ["const m = require(`../bitacora/bitacora.repository.js`);"],
            ["import * as x from \"../modules/bitacora/otro.js\";"],
            ['const n = Bitacora.collection.deleteMany({});'],
            ['await Bitacora\n  .collection.updateOne({}, {});'],
            ["await db.collection('bitacora').deleteMany({});"],
            ['await db.collection("bitacora").drop();'],
            ["await otro.aggregate([{ $out: 'bitacora' }]);"],
            ["await otro.aggregate([{ $merge: { into: 'bitacora' } }]);"],
            ["await otro.aggregate([{ '$out': 'bitacora' }]);"],
            ["await otro.aggregate().match({}).out('bitacora');"],
        ])('detecta %s en un archivo ajeno', (codigo) => {
            const raiz = createTree({ 'modules/ordenes/orden.service.ts': codigo });

            expect(findViolationsOutsideModule(raiz)).toEqual([expect.stringMatching(/^modules\/ordenes\/orden\.service\.ts: /)]);
        });

        it.each([
            ["import { recordAuditEntry } from '../bitacora/index.js';"],
            ["import { recordAuditEntry } from '../bitacora/index';"],
            ["import { recordAuditEntry } from '../bitacora';"],
            ["import { recordAuditEntry } from '../../modules/bitacora/index.js';"],
            ["import type { RegistroBitacora } from '../bitacora/index.js';"],
            ["import { x } from './bitacoras.js';"],
            ["import { x } from './mi-bitacora-vieja.js';"],
            ["await db.collection('bitacoras').find();"],
            ["await otro.aggregate([{ $match: { x: 1 } }, { $group: { _id: '$y' } }]);"],
            ["const total = 'about'.length; const timeout = 1;"],
            ["// await otro.aggregate([{ $out: 'bitacora' }]);"],
            ["// import { Bitacora } from '../bitacora/bitacora.model.js';"],
            ["/** Ejemplo: Bitacora.collection.deleteMany() */\nexport const x = 1;"],
        ])('no marca %s', (codigo) => {
            const raiz = createTree({ 'modules/ordenes/orden.service.ts': codigo });

            expect(findViolationsOutsideModule(raiz)).toEqual([]);
        });

        it('permite que los archivos del propio módulo usen sus piezas y exime las pruebas', () => {
            const raiz = createTree({
                'modules/bitacora/bitacora.service.ts': "import { Bitacora } from './bitacora.model.js';",
                'modules/bitacora/bitacora.model.ts': 'export const x = Bitacora.collection;',
                'modules/ordenes/orden.test.ts': "import { Bitacora } from '../bitacora/bitacora.model.js';",
            });

            expect(findViolationsOutsideModule(raiz)).toEqual([]);
        });

        it('indica cada archivo y todos sus motivos', () => {
            const raiz = createTree({
                'a/uno.ts': "import { Bitacora } from '../modules/bitacora/bitacora.model.js';\nBitacora.collection.drop();",
                'b/limpio.ts': "import { recordAuditEntry } from '../modules/bitacora/index.js';",
            });

            expect(findViolationsOutsideModule(raiz)).toEqual([
                'a/uno.ts: importa «../modules/bitacora/bitacora.model.js», usa el driver nativo sobre la colección bitacora',
            ]);
        });

        it('listExports separa valores y tipos y no cuenta comentarios', () => {
            expect(
                listExports("// export { oculto } from './x.js';\nexport { b, a } from './a.js';\nexport type { T, S } from './b.js';"),
            ).toEqual({ valores: ['a', 'b'], tipos: ['S', 'T'] });
        });
    });
});
