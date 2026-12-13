import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const execFileSyncMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync: execFileSyncMock }));

import {
    findRepositoryRoot,
    isCiEnvironment,
    isIgnoredByGit,
    listTrackedEnvFiles,
    readExampleValues,
    runGit,
} from '../repositorio.js';

let carpeta: string;
let raizDelProyecto: string;
let raizAjena: string;

beforeAll(async () => {
    carpeta = await mkdtemp(path.join(tmpdir(), 'repositorio-'));
    raizDelProyecto = path.join(carpeta, 'proyecto');
    raizAjena = path.join(carpeta, 'otro');
    await mkdir(path.join(raizDelProyecto, 'edward-motos-backend'), { recursive: true });
    await writeFile(path.join(raizDelProyecto, 'edward-motos-backend', 'package.json'), '{}');
    await mkdir(raizAjena);
});

afterAll(async () => {
    await rm(carpeta, { recursive: true, force: true });
});

beforeEach(() => {
    execFileSyncMock.mockReset();
});

describe('runGit', () => {
    it('ejecuta git sin shell, en la carpeta indicada, y devuelve su salida', () => {
        execFileSyncMock.mockReturnValue('salida\n');

        const salida = runGit(['status'], '/raiz');

        expect(salida).toBe('salida\n');
        expect(execFileSyncMock).toHaveBeenCalledWith(
            'git',
            ['status'],
            expect.objectContaining({ cwd: '/raiz', encoding: 'utf8' }),
        );
    });

    it('deja pasar el error de git', () => {
        execFileSyncMock.mockImplementation(() => {
            throw new Error('git no existe');
        });

        expect(() => runGit(['status'], '/raiz')).toThrow('git no existe');
    });
});

describe('findRepositoryRoot', () => {
    it('devuelve la raíz que da git si contiene edward-motos-backend/package.json', () => {
        execFileSyncMock.mockReturnValue(`${raizDelProyecto}\n`);

        expect(findRepositoryRoot('/cualquiera')).toBe(raizDelProyecto);
    });

    it('devuelve undefined si la raíz es de otro repositorio', () => {
        execFileSyncMock.mockReturnValue(`${raizAjena}\n`);

        expect(findRepositoryRoot('/cualquiera')).toBeUndefined();
    });

    it.each([
        ['git no está disponible', Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })],
        ['la carpeta no es un repositorio', Object.assign(new Error('fatal'), { status: 128 })],
    ])('devuelve undefined si %s', (_caso, error) => {
        execFileSyncMock.mockImplementation(() => {
            throw error;
        });

        expect(findRepositoryRoot('/cualquiera')).toBeUndefined();
    });
});

describe('listTrackedEnvFiles', () => {
    it('devuelve solo los archivos .env y .env.* de cualquier carpeta', () => {
        execFileSyncMock.mockReturnValue(
            ['.env.example', 'infra/.env', 'edward-motos-backend/.env.local', 'e2e/.env.production', 'src/env.ts', 'docs/.envrc', ''].join('\0'),
        );

        expect(listTrackedEnvFiles('/raiz')).toEqual([
            '.env.example',
            'infra/.env',
            'edward-motos-backend/.env.local',
            'e2e/.env.production',
        ]);
    });

    it('detecta los archivos de entorno sin distinguir mayúsculas', () => {
        execFileSyncMock.mockReturnValue(['.ENV', 'infra/.Env.Local', 'src/ENV.ts', ''].join('\0'));

        expect(listTrackedEnvFiles('/raiz')).toEqual(['.ENV', 'infra/.Env.Local']);
    });

    it('devuelve una lista vacía si no hay archivos de entorno', () => {
        execFileSyncMock.mockReturnValue('README.md\0src/app.ts\0');

        expect(listTrackedEnvFiles('/raiz')).toEqual([]);
    });

    it('pide la lista a git con -z desde la raíz', () => {
        execFileSyncMock.mockReturnValue('');

        listTrackedEnvFiles('/raiz');

        expect(execFileSyncMock).toHaveBeenCalledWith('git', ['ls-files', '-z'], expect.objectContaining({ cwd: '/raiz' }));
    });
});

describe('isIgnoredByGit', () => {
    it('devuelve true si git responde sin error', () => {
        execFileSyncMock.mockReturnValue('');

        expect(isIgnoredByGit('/raiz', '.env')).toBe(true);
        expect(execFileSyncMock).toHaveBeenCalledWith('git', ['check-ignore', '-q', '.env'], expect.anything());
    });

    it('devuelve false si git termina con código 1 (no ignorada)', () => {
        execFileSyncMock.mockImplementation(() => {
            throw Object.assign(new Error('no ignorada'), { status: 1 });
        });

        expect(isIgnoredByGit('/raiz', '.env.example')).toBe(false);
    });

    it.each([
        ['un error de git (código 128)', Object.assign(new Error('fatal'), { status: 128 })],
        ['un error sin código (git no existe)', new Error('spawn git ENOENT')],
    ])('vuelve a lanzar %s', (_caso, error) => {
        execFileSyncMock.mockImplementation(() => {
            throw error;
        });

        expect(() => isIgnoredByGit('/raiz', '.env')).toThrow(error);
    });
});

describe('readExampleValues', () => {
    /**
     * Escribe un archivo de ejemplo con el contenido dado.
     *
     * @param contenido - Texto del archivo.
     * @returns La ruta del archivo escrito.
     */
    async function writeExample(contenido: string): Promise<string> {
        const archivo = path.join(carpeta, `ejemplo-${Math.random().toString(36).slice(2)}.env`);
        await writeFile(archivo, contenido);
        return archivo;
    }

    it('devuelve el valor de la variable', async () => {
        expect(readExampleValues(await writeExample('A=1\nJWT_SECRET=abc\nB=2\n'), 'JWT_SECRET')).toEqual(['abc']);
    });

    it('devuelve una cadena vacía si la variable no tiene valor', async () => {
        expect(readExampleValues(await writeExample('JWT_SECRET=\n'), 'JWT_SECRET')).toEqual(['']);
    });

    it('lee bien un archivo con finales de línea CRLF y quita los espacios de los extremos', async () => {
        expect(readExampleValues(await writeExample('A=1\r\nJWT_SECRET=  valor  \r\n'), 'JWT_SECRET')).toEqual(['valor']);
    });

    it('ignora las líneas comentadas', async () => {
        expect(readExampleValues(await writeExample('# JWT_SECRET=comentada\nJWT_SECRET=real\n'), 'JWT_SECRET')).toEqual([
            'real',
        ]);
    });

    it('devuelve una lista vacía si la variable no está declarada', async () => {
        expect(readExampleValues(await writeExample('# JWT_SECRET=comentada\nOTRA=1\n'), 'JWT_SECRET')).toEqual([]);
    });

    it('no confunde una variable con otra que empieza igual', async () => {
        expect(readExampleValues(await writeExample('JWT_SECRET_OTRA=1\n'), 'JWT_SECRET')).toEqual([]);
    });

    it('devuelve todas las declaraciones, en orden, para que una repetida con valor no pase inadvertida', async () => {
        const archivo = await writeExample('JWT_SECRET=\nJWT_SECRET=clavereal\n');

        expect(readExampleValues(archivo, 'JWT_SECRET')).toEqual(['', 'clavereal']);
    });

    it('lanza un error si el archivo no existe', () => {
        expect(() => readExampleValues(path.join(carpeta, 'no-existe.env'), 'JWT_SECRET')).toThrow();
    });
});

describe('isCiEnvironment', () => {
    it.each([['true'], ['1'], ['yes'], ['TRUE'], ['  1  ']])('considera integración continua CI=%j', (valor) => {
        expect(isCiEnvironment(valor)).toBe(true);
    });

    it.each([[undefined], [''], ['   '], ['0'], ['false'], ['FALSE'], [' False ']])(
        'no considera integración continua CI=%j',
        (valor) => {
            expect(isCiEnvironment(valor)).toBe(false);
        },
    );
});
