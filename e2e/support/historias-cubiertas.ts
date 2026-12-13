import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Carpeta archivada de OpenSpec de una historia de usuario: `AAAA-MM-DD-hu-NNN-<nombre>`. */
const ARCHIVED_STORY_FOLDER = /^\d{4}-\d{2}-\d{2}-(hu-\d+)(?:-|$)/i

/** Llamada a `test(` o `test.only(` que no es un método de otro objeto (`regex.test(`). */
const PLAYWRIGHT_TEST_CALL = /(?<![\w.$])test(?:\.only)?\s*\(/

/** Una prueba de Playwright: su nombre de archivo y su contenido. */
export interface SpecFile {
  name: string
  source: string
}

/** Resultado de comprobar las historias archivadas contra las pruebas de Playwright. */
export interface StoryCoverageReport {
  /** Identificadores de las historias de usuario archivadas que se revisaron (`hu-012`). */
  checked: string[]
  /** Identificadores de las que no tienen una prueba de Playwright con al menos un `test(`. */
  missing: string[]
}

/**
 * Extrae los identificadores de las historias de usuario terminadas a partir de los nombres de
 * las carpetas de `openspec/changes/archive/`. Las historias técnicas (`ht-NN`) y cualquier otro
 * cambio (documentación, skills) se ignoran.
 *
 * @param archivedFolders - Nombres de las carpetas archivadas, como `2026-12-04-hu-012-registrar-orden`.
 * @returns Los identificadores en minúsculas (`hu-012`), sin repetir y en el orden en que aparecen.
 */
export function findStoryIds(archivedFolders: string[]): string[] {
  const ids: string[] = []
  for (const folder of archivedFolders) {
    const id = ARCHIVED_STORY_FOLDER.exec(folder)?.[1]?.toLowerCase()
    if (id !== undefined && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/**
 * Quita de un código TypeScript los comentarios de línea y de bloque, respetando las cadenas:
 * un `//` o un `/*` dentro de `'...'`, `"..."` o `` `...` `` (por ejemplo el glob `'**\/api/**'`)
 * no abre un comentario, y un `//` pegado al código (`a();// test(...)`) sí lo abre. Las cadenas
 * se conservan tal cual. Una comilla simple o doble sin cerrar termina al final de la línea.
 *
 * Límites aceptados: no reconoce los literales de expresión regular (una comilla dentro de uno,
 * como `/"/`, se trata como el inicio de una cadena) ni los comentarios dentro de `${...}` de una
 * plantilla.
 *
 * @param source - Código fuente.
 * @returns El mismo código sin comentarios; cada comentario de bloque se reemplaza por un espacio.
 */
function stripComments(source: string): string {
  let result = ''
  let index = 0
  while (index < source.length) {
    const char = source[index]!
    const next = source[index + 1]
    if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index++
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2)
      index = end === -1 ? source.length : end + 2
      result += ' '
    } else if (char === "'" || char === '"' || char === '`') {
      const start = index
      index++
      while (index < source.length && source[index] !== char) {
        if (source[index] === '\\') index++
        else if (char !== '`' && source[index] === '\n') break
        index++
      }
      index++
      result += source.slice(start, index)
    } else {
      result += char
      index++
    }
  }
  return result
}

/**
 * Indica si el código de un archivo de Playwright declara al menos una prueba. Ignora los
 * comentarios y no cuenta `test.skip`, `test.fixme` ni `test.describe`. Solo comprueba que exista:
 * no ejecuta el archivo ni juzga si la prueba valida los criterios de la historia, y un `test(`
 * escrito dentro de una cadena también cuenta.
 *
 * @param source - Contenido del archivo `.spec.ts`.
 * @returns `true` si hay una llamada a `test(` o `test.only(` fuera de un comentario.
 */
export function hasPlaywrightTest(source: string): boolean {
  return PLAYWRIGHT_TEST_CALL.test(stripComments(source))
}

/**
 * Busca las historias que no tienen una prueba de Playwright. Una historia `hu-012` la cubre un
 * archivo `hu-012-*.spec.ts` (con el guion, para no confundirla con `hu-0123`) que declare al
 * menos una prueba. Los `*.ataque.spec.ts` del probador adversarial son temporales y no cuentan.
 *
 * @param storyIds - Identificadores de las historias de usuario terminadas, en minúsculas.
 * @param specs - Archivos de `e2e/tests/` con su contenido.
 * @returns Los identificadores sin prueba, en el mismo orden que `storyIds`.
 */
export function findMissingStoryTests(storyIds: string[], specs: SpecFile[]): string[] {
  const candidates = specs.filter(
    ({ name }) => name.endsWith('.spec.ts') && !name.endsWith('.ataque.spec.ts'),
  )
  return storyIds.filter(
    (id) =>
      !candidates.some(
        ({ name, source }) => name.toLowerCase().startsWith(`${id}-`) && hasPlaywrightTest(source),
      ),
  )
}

/**
 * Lee una carpeta si existe.
 *
 * @param directory - Ruta de la carpeta.
 * @returns Sus entradas, o un arreglo vacío si la carpeta no existe.
 * @throws {Error} Si la carpeta no se puede leer por un motivo distinto de que no exista.
 */
function readDirectoryIfExists(directory: string) {
  try {
    return readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/**
 * Comprueba que cada historia de usuario archivada tenga su prueba de Playwright (HT-17, CA3).
 *
 * @param archiveDirectory - Carpeta `openspec/changes/archive/`; si no existe, no hay historias.
 * @param testsDirectory - Carpeta `e2e/tests/` con los archivos de Playwright.
 * @returns Las historias revisadas y las que no tienen prueba.
 * @throws {Error} Si alguna de las dos carpetas existe pero no se puede leer.
 */
export function checkStoryCoverage(
  archiveDirectory: string,
  testsDirectory: string,
): StoryCoverageReport {
  const archivedFolders = readDirectoryIfExists(archiveDirectory)
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
  const checked = findStoryIds(archivedFolders)
  const specs = readDirectoryIfExists(testsDirectory)
    .filter((entry) => entry.isFile() && entry.name.endsWith('.spec.ts'))
    .map((entry) => ({
      name: entry.name,
      source: readFileSync(join(testsDirectory, entry.name), 'utf8'),
    }))
  return { checked, missing: findMissingStoryTests(checked, specs) }
}
