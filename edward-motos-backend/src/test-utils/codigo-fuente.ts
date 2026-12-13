import { readdirSync } from 'node:fs';
import path from 'node:path';

/** Carpeta de `src/` con código generado (cliente de Prisma), que no se escribe a mano. */
const CARPETA_GENERADA = 'generated';

/** Extensiones de código que TypeScript compila: `.ts`, `.mts`, `.cts`, `.tsx`, `.jsx`… */
const EXTENSION_DE_CODIGO = /\.[cm]?[tj]sx?$/;
const EXTENSION_DE_PRUEBA = /\.test\.[cm]?[tj]sx?$/;

/** Comentarios de bloque y de línea, o una cadena (que se conserva: un `//` dentro de ella no es comentario). */
const COMENTARIO_O_CADENA = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)/g;

/**
 * Quita los comentarios de un código, respetando las cadenas, para que un comentario que cite una
 * importación no cuente como importación. Lo usan las pruebas de arquitectura.
 *
 * @param codigo - Texto del archivo.
 * @returns El mismo texto sin comentarios.
 */
export function stripComments(codigo: string): string {
    return codigo.replace(COMENTARIO_O_CADENA, (coincidencia, cadena: string | undefined) =>
        cadena === undefined ? ' ' : coincidencia,
    );
}

/**
 * Lista los archivos de código de producción bajo una carpeta, sin pruebas ni código generado.
 * Las rutas son relativas a la carpeta y usan `/`. Lo usan las pruebas de arquitectura.
 *
 * @param raiz - Carpeta desde la que se busca (en el repositorio, `src/`).
 * @returns Las rutas relativas, ordenadas.
 * @throws Si `raiz` no se puede leer.
 */
export function listProductionSourceFiles(raiz: string): string[] {
    const archivos: string[] = [];
    const recorrer = (carpeta: string): void => {
        for (const entrada of readdirSync(carpeta, { withFileTypes: true })) {
            const completa = path.join(carpeta, entrada.name);
            const relativa = path.relative(raiz, completa).split(path.sep).join('/');
            if (entrada.isDirectory()) {
                if (relativa !== CARPETA_GENERADA) {
                    recorrer(completa);
                }
            } else if (EXTENSION_DE_CODIGO.test(entrada.name) && !EXTENSION_DE_PRUEBA.test(entrada.name)) {
                archivos.push(relativa);
            }
        }
    };
    recorrer(raiz);
    return archivos.sort();
}
