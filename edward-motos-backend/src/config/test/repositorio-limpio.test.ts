import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
    findRepositoryRoot,
    isCiEnvironment,
    isIgnoredByGit,
    listTrackedEnvFiles,
    readExampleValues,
} from '../../test-utils/repositorio.js';

/** Carpetas que usan un `.env` propio, relativas a la raíz del repositorio (RNF14, HT-14). */
const CARPETAS_CON_ENV = ['.', 'edward-motos-backend', 'infra', 'e2e', 'edward-motos-frontend'];

/** Variantes de archivo de entorno que el patrón `.env.*` de `.gitignore` debe ignorar. */
const VARIANTES_DE_ENV = ['.env.local', '.env.production', '.env.development.local'];

const raiz = findRepositoryRoot(path.dirname(fileURLToPath(import.meta.url)));

// Sin git la comprobación se omite, salvo en CI (variable `CI` con valor, distinto de 0 y false):
// allí un clon siempre existe y omitirla en silencio dejaría de vigilar el repositorio
if (!raiz && isCiEnvironment(process.env.CI)) {
    it('encuentra el repositorio con git (obligatorio en CI)', () => {
        throw new Error(
            'No se encontró el repositorio con git (¿git no está instalado o la carpeta no es un clon?). ' +
                'En CI esta comprobación no se omite.',
        );
    });
}

describe.skipIf(!raiz)('repositorio limpio de secretos (RNF14)', () => {
    it('los únicos archivos de entorno versionados son .env.example', () => {
        const versionados = listTrackedEnvFiles(raiz!);

        expect(versionados.length).toBeGreaterThan(0);
        for (const ruta of versionados) {
            expect(path.posix.basename(ruta), `${ruta} no debería estar versionado`).toBe('.env.example');
        }
    });

    it('versiona un .env.example en la API y otro en infra', () => {
        const versionados = listTrackedEnvFiles(raiz!);

        expect(versionados).toContain('edward-motos-backend/.env.example');
        expect(versionados).toContain('infra/.env.example');
    });

    it.each(CARPETAS_CON_ENV)('git ignora el .env de la carpeta «%s»', (carpeta) => {
        const ruta = path.posix.join(carpeta, '.env');

        expect(isIgnoredByGit(raiz!, ruta), `${ruta} debería estar ignorado`).toBe(true);
    });

    it.each(VARIANTES_DE_ENV)('git ignora %s en la raíz y en la API', (archivo) => {
        for (const carpeta of ['.', 'edward-motos-backend']) {
            const ruta = path.posix.join(carpeta, archivo);

            expect(isIgnoredByGit(raiz!, ruta), `${ruta} debería estar ignorado`).toBe(true);
        }
    });

    it('git no ignora .env.example, para que se versione', () => {
        expect(isIgnoredByGit(raiz!, 'edward-motos-backend/.env.example')).toBe(false);
        expect(isIgnoredByGit(raiz!, 'infra/.env.example')).toBe(false);
    });

    it('el .env.example de la API declara JWT_SECRET una sola vez y sin valor', () => {
        const archivo = path.join(raiz!, 'edward-motos-backend', '.env.example');

        expect(readExampleValues(archivo, 'JWT_SECRET')).toEqual(['']);
    });
});
