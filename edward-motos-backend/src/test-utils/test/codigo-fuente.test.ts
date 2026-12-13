import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listProductionSourceFiles, stripComments } from '../codigo-fuente.js';

describe('stripComments', () => {
    it('quita los comentarios de línea y de bloque', () => {
        const limpio = stripComments("const a = 1; // import 'x'\n/* import('y') */\nconst b = 2;");

        expect(limpio).not.toContain("import 'x'");
        expect(limpio).not.toContain("import('y')");
        expect(limpio).toContain('const a = 1;');
        expect(limpio).toContain('const b = 2;');
    });

    it('conserva las cadenas, aunque contengan algo que parece un comentario', () => {
        expect(stripComments("const url = 'http://x.com';")).toBe("const url = 'http://x.com';");
        expect(stripComments('const r = "/* no es comentario */";')).toBe('const r = "/* no es comentario */";');
        expect(stripComments('const t = `// tampoco`;')).toBe('const t = `// tampoco`;');
    });

    it('sigue viendo el código que va después de una cadena con «//» en la misma línea', () => {
        expect(stripComments("const u = 'http://x'; const a = require('argon2'); // fin")).toContain("require('argon2')");
    });

    it('devuelve el mismo texto si no hay comentarios, y una cadena vacía para una vacía', () => {
        expect(stripComments('export const x = 1;')).toBe('export const x = 1;');
        expect(stripComments('')).toBe('');
    });
});

describe('listProductionSourceFiles', () => {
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
        const raiz = mkdtempSync(path.join(tmpdir(), 'codigo-fuente-'));
        temporales.push(raiz);
        for (const [ruta, contenido] of Object.entries(archivos)) {
            const destino = path.join(raiz, ...ruta.split('/'));
            mkdirSync(path.dirname(destino), { recursive: true });
            writeFileSync(destino, contenido);
        }
        return raiz;
    }

    it('lista los archivos de código con rutas relativas y con «/», ordenadas, en cualquier profundidad', () => {
        const raiz = createTree({ 'b/c/dos.ts': '', 'a.ts': '', 'b/uno.mts': '', 'b/tres.cts': '', 'z.tsx': '', 'y.js': '', 'x.jsx': '' });

        expect(listProductionSourceFiles(raiz)).toEqual(['a.ts', 'b/c/dos.ts', 'b/tres.cts', 'b/uno.mts', 'x.jsx', 'y.js', 'z.tsx']);
    });

    it('excluye las pruebas, de cualquier extensión de código', () => {
        const raiz = createTree({ 'a.test.ts': '', 'b.test.mts': '', 'c.ataque.test.ts': '', 'd.test.tsx': '', 'e.ts': '' });

        expect(listProductionSourceFiles(raiz)).toEqual(['e.ts']);
    });

    it('excluye la carpeta generated de la raíz y no otra con el mismo nombre más abajo', () => {
        const raiz = createTree({ 'generated/prisma/client.ts': '', 'modules/x/generated/a.ts': '', 'real.ts': '' });

        expect(listProductionSourceFiles(raiz)).toEqual(['modules/x/generated/a.ts', 'real.ts']);
    });

    it('ignora los archivos que no son código', () => {
        const raiz = createTree({ 'README.md': '', 'datos.json': '{}', 'estilos.css': '', 'a.ts': '' });

        expect(listProductionSourceFiles(raiz)).toEqual(['a.ts']);
    });

    it('devuelve una lista vacía para una carpeta sin código', () => {
        expect(listProductionSourceFiles(createTree({ 'README.md': '' }))).toEqual([]);
    });

    it('lanza un error si la carpeta no existe', () => {
        expect(() => listProductionSourceFiles(path.join(tmpdir(), 'no-existe-codigo-fuente-xyz'))).toThrow();
    });
});
