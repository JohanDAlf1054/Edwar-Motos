import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WEB_ROOT } from '../../http/web-static.js';

// `cp` y `rename` reales por defecto; las pruebas los hacen fallar para simular un corte a mitad de
// la copia y un renombrado bloqueado por otra copia simultánea
vi.mock('node:fs/promises', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs/promises')>();
    return { ...actual, cp: vi.fn(actual.cp), rename: vi.fn(actual.rename) };
});
import { assertWebTarget, copyWebDist, isEntryModule } from '../copy-web-dist.js';

let base: string;
let source: string;
let target: string;

// Raíz ficticia para las tablas de it.each, que se evalúan antes de crear la carpeta temporal
const RAIZ_FICTICIA = path.resolve(tmpdir(), 'copy-web-ficticia');

/**
 * Indica si existe un archivo o carpeta.
 *
 * @param ruta - Ruta a comprobar.
 * @returns `true` si existe.
 */
async function exists(ruta: string): Promise<boolean> {
    return stat(ruta).then(
        () => true,
        () => false,
    );
}

beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'copy-web-'));
    source = path.join(base, 'edward-motos-frontend', 'dist');
    target = path.join(base, 'edward-motos-backend', 'public');
    await mkdir(path.join(source, 'assets'), { recursive: true });
    await writeFile(path.join(source, 'index.html'), '<html>nuevo</html>');
    await writeFile(path.join(source, 'assets', 'app-1.js'), 'js nuevo');
});

afterEach(async () => {
    await rm(base, { recursive: true, force: true });
});

describe('assertWebTarget', () => {
    it('acepta exactamente la carpeta permitida, con barra final, con .. o con otras mayúsculas en Windows', () => {
        expect(() => assertWebTarget(target, target)).not.toThrow();
        expect(() => assertWebTarget(`${target}${path.sep}`, target)).not.toThrow();
        expect(() => assertWebTarget(path.join(target, '..', 'public'), target)).not.toThrow();

        if (process.platform === 'win32') {
            expect(() => assertWebTarget(target.toUpperCase(), target)).not.toThrow();
        }
    });

    it('por defecto, la carpeta permitida es edward-motos-backend/public de este repositorio', () => {
        expect(() => assertWebTarget(DEFAULT_WEB_ROOT)).not.toThrow();
        expect(() => assertWebTarget(path.resolve(DEFAULT_WEB_ROOT, '..', 'public'))).not.toThrow();
    });

    it.each([
        ['otra carpeta', path.join(RAIZ_FICTICIA, 'edward-motos-backend')],
        ['la public de otro clon del repositorio', path.join(RAIZ_FICTICIA, 'otro', 'edward-motos-backend', 'public')],
        ['una carpeta public cualquiera', path.join(RAIZ_FICTICIA, 'otro', 'public')],
        ['un subdirectorio de public', path.join(RAIZ_FICTICIA, 'edward-motos-backend', 'public', 'assets')],
        ['la carpeta que contiene a public', path.join(RAIZ_FICTICIA, 'edward-motos-backend')],
        ['la raíz del repositorio', RAIZ_FICTICIA],
        ['una ruta vacía', ''],
    ])('rechaza %s', (_nombre, ruta) => {
        expect(() => assertWebTarget(ruta, path.join(RAIZ_FICTICIA, 'edward-motos-backend', 'public'))).toThrow(
            /solo reemplaza/,
        );
    });

    it('rechaza la public de otro clon con la carpeta permitida por defecto', () => {
        expect(() => assertWebTarget(path.join(RAIZ_FICTICIA, 'otro', 'edward-motos-backend', 'public'))).toThrow(
            /solo reemplaza/,
        );
    });
});

describe('copyWebDist', () => {
    it('copia el árbol de la web, subcarpetas incluidas', async () => {
        await copyWebDist({ source, target, allowedTarget: target });

        expect(await readFile(path.join(target, 'index.html'), 'utf8')).toBe('<html>nuevo</html>');
        expect(await readFile(path.join(target, 'assets', 'app-1.js'), 'utf8')).toBe('js nuevo');
    });

    it('crea las carpetas intermedias del destino si no existen', async () => {
        const profundo = path.join(base, 'a', 'b', 'edward-motos-backend', 'public');

        await copyWebDist({ source, target: profundo, allowedTarget: profundo });

        expect(await readFile(path.join(profundo, 'index.html'), 'utf8')).toBe('<html>nuevo</html>');
    });

    it('reemplaza lo que hubiera en el destino, sin dejar archivos viejos ni carpetas temporales', async () => {
        await mkdir(path.join(target, 'assets'), { recursive: true });
        await writeFile(path.join(target, 'index.html'), '<html>viejo</html>');
        await writeFile(path.join(target, 'assets', 'app-0.js'), 'js viejo');

        await copyWebDist({ source, target, allowedTarget: target });

        expect(await readFile(path.join(target, 'index.html'), 'utf8')).toBe('<html>nuevo</html>');
        expect(await exists(path.join(target, 'assets', 'app-0.js'))).toBe(false);
        expect(await readdir(path.dirname(target))).toEqual(['public']);
    });

    it('falla sin tocar el destino si el origen no tiene index.html', async () => {
        await rm(path.join(source, 'index.html'));
        await mkdir(target, { recursive: true });
        await writeFile(path.join(target, 'index.html'), '<html>viejo</html>');

        await expect(copyWebDist({ source, target, allowedTarget: target })).rejects.toThrow(
            /ejecuta primero pnpm build:web/,
        );

        expect(await readFile(path.join(target, 'index.html'), 'utf8')).toBe('<html>viejo</html>');
    });

    it('falla si el origen no existe o su index.html es una carpeta', async () => {
        await expect(
            copyWebDist({ source: path.join(base, 'no-existe'), target, allowedTarget: target }),
        ).rejects.toThrow(/ejecuta primero pnpm build:web/);

        await rm(path.join(source, 'index.html'));
        await mkdir(path.join(source, 'index.html'));
        await expect(copyWebDist({ source, target, allowedTarget: target })).rejects.toThrow(
            /ejecuta primero pnpm build:web/,
        );
    });

    it('se niega a borrar un destino que no es public, sin tocarlo', async () => {
        const ajeno = path.join(base, 'datos');
        await mkdir(ajeno);
        await writeFile(path.join(ajeno, 'importante.txt'), 'no borrar');

        await expect(copyWebDist({ source, target: ajeno, allowedTarget: target })).rejects.toThrow(
            /solo reemplaza/,
        );

        expect(await readFile(path.join(ajeno, 'importante.txt'), 'utf8')).toBe('no borrar');
    });

    it('rechaza un origen igual al destino sin borrar la web', async () => {
        await mkdir(target, { recursive: true });
        await writeFile(path.join(target, 'index.html'), '<html>actual</html>');

        await expect(copyWebDist({ source: target, target, allowedTarget: target })).rejects.toThrow(
            /no pueden ser la misma carpeta ni contenerse/,
        );

        expect(await readFile(path.join(target, 'index.html'), 'utf8')).toBe('<html>actual</html>');
    });

    it('rechaza un origen dentro del destino y un destino dentro del origen, sin borrar la web', async () => {
        const dentroDelDestino = path.join(target, 'sub');
        await mkdir(dentroDelDestino, { recursive: true });
        await writeFile(path.join(dentroDelDestino, 'index.html'), 'sub');
        await writeFile(path.join(target, 'index.html'), '<html>actual</html>');

        await expect(copyWebDist({ source: dentroDelDestino, target, allowedTarget: target })).rejects.toThrow(
            /no pueden ser la misma carpeta/,
        );
        expect(await readFile(path.join(target, 'index.html'), 'utf8')).toBe('<html>actual</html>');

        const destinoDentro = path.join(source, 'edward-motos-backend', 'public');
        await mkdir(destinoDentro, { recursive: true });
        await writeFile(path.join(destinoDentro, 'index.html'), 'dentro');

        await expect(
            copyWebDist({ source, target: destinoDentro, allowedTarget: destinoDentro }),
        ).rejects.toThrow(/no pueden ser la misma carpeta/);
        expect(await readFile(path.join(destinoDentro, 'index.html'), 'utf8')).toBe('dentro');
    });

    it('un fallo a mitad de la copia deja la web anterior intacta y sin carpetas temporales', async () => {
        await mkdir(target, { recursive: true });
        await writeFile(path.join(target, 'index.html'), '<html>viejo</html>');
        const fallo = new Error('disco lleno');
        vi.mocked(cp).mockImplementationOnce(async (_origen, destino) => {
            await mkdir(destino as string, { recursive: true });
            await writeFile(path.join(destino as string, 'index.html'), '<html>a medias</html>');
            throw fallo;
        });

        await expect(copyWebDist({ source, target, allowedTarget: target })).rejects.toBe(fallo);

        expect(await readFile(path.join(target, 'index.html'), 'utf8')).toBe('<html>viejo</html>');
        expect(await readdir(path.dirname(target))).toEqual(['public']);
    });

    it('reintenta el renombrado si falla un momento (otra copia está reemplazando el destino)', async () => {
        const bloqueo = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
        vi.mocked(rename).mockRejectedValueOnce(bloqueo).mockRejectedValueOnce(bloqueo);

        await copyWebDist({ source, target, allowedTarget: target });

        expect(rename).toHaveBeenCalledTimes(3);
        expect(await readFile(path.join(target, 'index.html'), 'utf8')).toBe('<html>nuevo</html>');
        expect(await readdir(path.dirname(target))).toEqual(['public']);
    });

    it('si el destino ya tiene la web completa cuando falla el renombrado, termina sin error', async () => {
        vi.mocked(rename).mockImplementationOnce(async () => {
            await mkdir(target, { recursive: true });
            await writeFile(path.join(target, 'index.html'), '<html>de otra copia</html>');
            throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
        });

        await copyWebDist({ source, target, allowedTarget: target });

        expect(rename).toHaveBeenCalledOnce();
        expect(await readFile(path.join(target, 'index.html'), 'utf8')).toBe('<html>de otra copia</html>');
        expect(await readdir(path.dirname(target))).toEqual(['public']);
    });

    it('si el renombrado sigue fallando tras los reintentos, lanza el error y limpia la carpeta temporal', async () => {
        const bloqueo = Object.assign(new Error('EPERM: sigue bloqueado'), { code: 'EPERM' });
        vi.mocked(rename).mockRejectedValue(bloqueo);

        try {
            await expect(copyWebDist({ source, target, allowedTarget: target })).rejects.toBe(bloqueo);
            expect(rename).toHaveBeenCalledTimes(10);
        } finally {
            vi.mocked(rename).mockReset();
        }

        expect(await readdir(path.dirname(target))).toEqual([]);
    });

    it('varias copias simultáneas terminan sin error y dejan la web completa', async () => {
        for (let i = 0; i < 100; i++) {
            await writeFile(path.join(source, 'assets', `f${i}.js`), `js ${i}`);
        }

        for (let ronda = 0; ronda < 3; ronda++) {
            const resultados = await Promise.allSettled([
                copyWebDist({ source, target, allowedTarget: target }),
                copyWebDist({ source, target, allowedTarget: target }),
                copyWebDist({ source, target, allowedTarget: target }),
            ]);

            expect(resultados.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
            expect(await readFile(path.join(target, 'index.html'), 'utf8')).toBe('<html>nuevo</html>');
            expect(await readFile(path.join(target, 'assets', 'f99.js'), 'utf8')).toBe('js 99');
            expect(await readdir(path.dirname(target))).toEqual(['public']);
        }
    });
});

describe('isEntryModule', () => {
    it('es verdadero cuando el módulo es el script de entrada', async () => {
        const script = path.join(base, 'script.ts');
        await writeFile(script, '');

        expect(isEntryModule(pathToFileURL(script).href, script)).toBe(true);
    });

    it('es falso cuando el script de entrada es otro archivo', async () => {
        const script = path.join(base, 'script.ts');
        const otro = path.join(base, 'otro.ts');
        await writeFile(script, '');
        await writeFile(otro, '');

        expect(isEntryModule(pathToFileURL(script).href, otro)).toBe(false);
    });

    it('es falso sin script de entrada o si la ruta no existe', async () => {
        const script = path.join(base, 'script.ts');
        await writeFile(script, '');

        expect(isEntryModule(pathToFileURL(script).href, undefined)).toBe(false);
        expect(isEntryModule(pathToFileURL(script).href, '')).toBe(false);
        expect(isEntryModule(pathToFileURL(script).href, path.join(base, 'no-existe.ts'))).toBe(false);
    });

    it.runIf(process.platform === 'win32')(
        'ignora las mayúsculas de la ruta en Windows, como la letra de unidad',
        async () => {
            const script = path.join(base, 'script.ts');
            await writeFile(script, '');
            const [unidad, ...resto] = script.split(':');

            expect(isEntryModule(pathToFileURL(script).href, `${unidad!.toLowerCase()}:${resto.join(':')}`)).toBe(true);
            expect(isEntryModule(pathToFileURL(script).href, `${unidad!.toUpperCase()}:${resto.join(':')}`)).toBe(true);
        },
    );
});
