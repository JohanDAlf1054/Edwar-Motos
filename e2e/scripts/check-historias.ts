import { fileURLToPath } from 'node:url'
import { checkStoryCoverage } from '../support/historias-cubiertas.ts'

/** Cambios archivados de OpenSpec: una carpeta por historia terminada. */
const ARCHIVE_DIRECTORY = fileURLToPath(new URL('../../openspec/changes/archive/', import.meta.url))

/** Pruebas de Playwright. */
const TESTS_DIRECTORY = fileURLToPath(new URL('../tests/', import.meta.url))

/**
 * Comprueba que cada historia de usuario archivada tenga su prueba de Playwright
 * (`e2e/tests/hu-NNN-*.spec.ts` con al menos un `test(`), según HT-17 (CA3). Imprime las historias
 * revisadas y, si falta alguna, las nombra en el error estándar y termina con código 1 para que el
 * CI falle. No necesita bases de datos ni navegador.
 */
function checkStories(): void {
  const { checked, missing } = checkStoryCoverage(ARCHIVE_DIRECTORY, TESTS_DIRECTORY)
  if (missing.length > 0) {
    console.error(
      `Historias de usuario terminadas sin prueba de Playwright: ${missing.join(', ')}.\n` +
        'Cada una necesita un archivo e2e/tests/hu-NNN-<nombre>.spec.ts con al menos un test(...).',
    )
    process.exit(1)
  }
  console.log(
    checked.length === 0
      ? 'No hay historias de usuario archivadas que revisar.'
      : `Todas las historias de usuario archivadas tienen su prueba de Playwright: ${checked.join(', ')}.`,
  )
}

checkStories()
