import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  checkStoryCoverage,
  findMissingStoryTests,
  findStoryIds,
  hasPlaywrightTest,
} from '../historias-cubiertas.ts'

describe('findStoryIds', () => {
  it('extrae el identificador de una historia de usuario archivada', () => {
    expect(findStoryIds(['2026-12-10-hu-012-registrar-orden'])).toEqual(['hu-012'])
  })

  it('ignora las historias técnicas y los cambios que no son historias', () => {
    expect(
      findStoryIds([
        '2026-12-04-ht-13-validar-sanear-backend',
        '2026-12-04-ht-14-configurar-secretos-entorno',
        '2026-12-05-agregar-skill-commit',
      ]),
    ).toEqual([])
  })

  it('devuelve los identificadores en minúsculas, sin repetir y en orden', () => {
    expect(
      findStoryIds([
        '2026-12-10-HU-012-registrar-orden',
        '2026-12-11-hu-003-listar',
        '2026-12-12-hu-012-ajuste',
      ]),
    ).toEqual(['hu-012', 'hu-003'])
  })

  it('acepta una carpeta cuyo nombre termina en el identificador', () => {
    expect(findStoryIds(['2026-12-10-hu-7'])).toEqual(['hu-7'])
  })

  it('no toma un identificador que no está justo después de la fecha', () => {
    expect(findStoryIds(['hu-012-sin-fecha', '2026-12-10-nueva-hu-012', '2026-12-10-hu-012a'])).toEqual([])
  })

  it('devuelve un arreglo vacío si no hay carpetas', () => {
    expect(findStoryIds([])).toEqual([])
  })
})

describe('hasPlaywrightTest', () => {
  it('reconoce una prueba declarada con test(', () => {
    expect(hasPlaywrightTest("test('registra la orden', async ({ page }) => {})")).toBe(true)
  })

  it('reconoce test.only(', () => {
    expect(hasPlaywrightTest("test.only('registra', async () => {})")).toBe(true)
  })

  it('reconoce una prueba dentro de test.describe', () => {
    expect(
      hasPlaywrightTest("test.describe('Orden', () => {\n  test('crea', async () => {})\n})"),
    ).toBe(true)
  })

  it('no cuenta un archivo vacío ni uno con solo importaciones', () => {
    expect(hasPlaywrightTest('')).toBe(false)
    expect(hasPlaywrightTest("import { test } from '@playwright/test'")).toBe(false)
  })

  it('no cuenta test.describe, test.skip ni test.fixme sin una prueba', () => {
    expect(hasPlaywrightTest("test.describe('Orden', () => {})")).toBe(false)
    expect(hasPlaywrightTest("test.skip('pendiente', async () => {})")).toBe(false)
    expect(hasPlaywrightTest("test.fixme('roto', async () => {})")).toBe(false)
  })

  it('no cuenta una prueba comentada', () => {
    expect(hasPlaywrightTest("// test('comentada', async () => {})")).toBe(false)
    expect(hasPlaywrightTest("  // test('comentada', async () => {})")).toBe(false)
    expect(hasPlaywrightTest("/* test('comentada', async () => {}) */")).toBe(false)
    expect(hasPlaywrightTest("/*\n * test('comentada')\n */")).toBe(false)
  })

  it('cuenta una prueba con un comentario al final de la línea', () => {
    expect(hasPlaywrightTest("test('crea', async () => {}) // HU-012")).toBe(true)
  })

  it('no confunde el método test de otro objeto con una prueba', () => {
    expect(hasPlaywrightTest("const ok = /orden/.test('orden')")).toBe(false)
    expect(hasPlaywrightTest("const ok = pattern.test('orden')")).toBe(false)
    expect(hasPlaywrightTest("function mytest(a) { return a }; mytest('x')")).toBe(false)
  })

  it('acepta un espacio entre test y el paréntesis', () => {
    expect(hasPlaywrightTest("test ('crea', async () => {})")).toBe(true)
  })

  it('no cuenta una prueba comentada con // pegado al código', () => {
    expect(hasPlaywrightTest("await a();// test('a', async () => {})")).toBe(false)
    expect(hasPlaywrightTest("function f() {}// test('a', async () => {})")).toBe(false)
  })

  it('cuenta la prueba aunque un glob con /* o ** esté antes en una cadena', () => {
    const source = [
      "import { test } from '@playwright/test'",
      "test.beforeEach(async ({ page }) => { await page.route('**/api/**', (r) => r.abort()) })",
      "test('a', async ({ page }) => { await page.route('**/health', (r) => r.abort()) })",
    ].join('\n')

    expect(hasPlaywrightTest(source)).toBe(true)
  })

  it('cuenta la prueba aunque un comentario // mencione /* antes', () => {
    const source = [
      '// Intercepta las rutas /api/* del servidor',
      "test('x', async ({ page }) => {",
      "  await page.route('**/api/health', (r) => r.abort())",
      '})',
    ].join('\n')

    expect(hasPlaywrightTest(source)).toBe(true)
  })

  it('cuenta la prueba aunque una cadena con // esté en la misma línea', () => {
    expect(hasPlaywrightTest("const b = 'a //'; test('x', async () => {})")).toBe(true)
    expect(hasPlaywrightTest('const b = "a /*"; test(\'x\', async () => {}); const c = "*/"')).toBe(true)
  })

  it('respeta las comillas escapadas y las plantillas de varias líneas', () => {
    expect(hasPlaywrightTest("const a = 'it\\'s //'; test('x', async () => {})")).toBe(true)
    expect(hasPlaywrightTest('const a = `línea 1\n// no es comentario\n`; test(\'x\', async () => {})')).toBe(true)
  })

  it('una comilla dentro de un comentario no abre una cadena', () => {
    expect(hasPlaywrightTest("// no es una cadena: it's\ntest('x', async () => {})")).toBe(true)
    expect(hasPlaywrightTest("/* it's */ test('x', async () => {})")).toBe(true)
  })

  it('una comilla sin cerrar termina al final de la línea', () => {
    expect(hasPlaywrightTest("const a = 'sin cerrar\ntest('x', async () => {})")).toBe(true)
  })

  it('un comentario de bloque sin cerrar tapa el resto del archivo', () => {
    expect(hasPlaywrightTest("/* sin cerrar\ntest('x', async () => {})")).toBe(false)
  })

  it('un comentario después de una cadena sigue siendo comentario', () => {
    expect(hasPlaywrightTest("const a = 'x' // test('a', async () => {})")).toBe(false)
    expect(hasPlaywrightTest("const a = 'x' /* test('a', async () => {}) */")).toBe(false)
  })

  it('no trata como comentario una URL con // dentro de una cadena', () => {
    expect(hasPlaywrightTest("test('abre', async ({ page }) => { await page.goto('http://localhost') })")).toBe(
      true,
    )
  })
})

describe('findMissingStoryTests', () => {
  const withTest = "test('valida los criterios', async () => {})"

  it('no reporta una historia con su prueba', () => {
    expect(findMissingStoryTests(['hu-012'], [{ name: 'hu-012-registrar-orden.spec.ts', source: withTest }])).toEqual(
      [],
    )
  })

  it('reporta una historia sin ningún archivo', () => {
    expect(findMissingStoryTests(['hu-012'], [{ name: 'health.spec.ts', source: withTest }])).toEqual(['hu-012'])
  })

  it('reporta una historia cuyo archivo no tiene ninguna prueba', () => {
    expect(
      findMissingStoryTests(['hu-012'], [{ name: 'hu-012-registrar-orden.spec.ts', source: 'export {}' }]),
    ).toEqual(['hu-012'])
  })

  it('no confunde hu-012 con hu-0123', () => {
    expect(findMissingStoryTests(['hu-012'], [{ name: 'hu-0123-otra.spec.ts', source: withTest }])).toEqual(['hu-012'])
    expect(findMissingStoryTests(['hu-0123'], [{ name: 'hu-012-otra.spec.ts', source: withTest }])).toEqual(['hu-0123'])
  })

  it('no cuenta los archivos que no terminan en .spec.ts', () => {
    expect(findMissingStoryTests(['hu-012'], [{ name: 'hu-012-notas.ts', source: withTest }])).toEqual(['hu-012'])
  })

  it('no cuenta los archivos temporales del probador adversarial', () => {
    expect(findMissingStoryTests(['hu-012'], [{ name: 'hu-012-x.ataque.spec.ts', source: withTest }])).toEqual([
      'hu-012',
    ])
  })

  it('basta un archivo con prueba aunque otro de la misma historia esté vacío', () => {
    expect(
      findMissingStoryTests(
        ['hu-012'],
        [
          { name: 'hu-012-a.spec.ts', source: 'export {}' },
          { name: 'hu-012-b.spec.ts', source: withTest },
        ],
      ),
    ).toEqual([])
  })

  it('devuelve las faltantes en el orden recibido', () => {
    expect(
      findMissingStoryTests(['hu-003', 'hu-012', 'hu-020'], [{ name: 'hu-012-a.spec.ts', source: withTest }]),
    ).toEqual(['hu-003', 'hu-020'])
  })

  it('no reporta nada si no hay historias', () => {
    expect(findMissingStoryTests([], [])).toEqual([])
  })
})

describe('checkStoryCoverage', () => {
  let root: string
  let archive: string
  let tests: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'historias-cubiertas-'))
    archive = join(root, 'archive')
    tests = join(root, 'tests')
    mkdirSync(archive)
    mkdirSync(tests)
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('revisa solo las historias de usuario archivadas y reporta las que no tienen prueba', () => {
    mkdirSync(join(archive, '2026-12-04-ht-13-validar-sanear-backend'))
    mkdirSync(join(archive, '2026-12-10-hu-012-registrar-orden'))
    mkdirSync(join(archive, '2026-12-11-hu-013-listar-ordenes'))
    writeFileSync(join(tests, 'hu-012-registrar-orden.spec.ts'), "test('crea', async () => {})")
    writeFileSync(join(tests, 'health.spec.ts'), "test('salud', async () => {})")

    expect(checkStoryCoverage(archive, tests)).toEqual({
      checked: ['hu-012', 'hu-013'],
      missing: ['hu-013'],
    })
  })

  it('no reporta nada cuando todas las historias tienen su prueba', () => {
    mkdirSync(join(archive, '2026-12-10-hu-012-registrar-orden'))
    writeFileSync(join(tests, 'hu-012-registrar-orden.spec.ts'), "test('crea', async () => {})")

    expect(checkStoryCoverage(archive, tests).missing).toEqual([])
  })

  it('ignora los archivos sueltos de la carpeta archivada (solo cuentan las carpetas)', () => {
    writeFileSync(join(archive, '2026-12-10-hu-012-registrar-orden'), 'no es una carpeta')

    expect(checkStoryCoverage(archive, tests)).toEqual({ checked: [], missing: [] })
  })

  it('no revisa nada si la carpeta archivada no existe', () => {
    expect(checkStoryCoverage(join(root, 'no-existe'), tests)).toEqual({ checked: [], missing: [] })
  })

  it('reporta todas las historias si la carpeta de pruebas no existe', () => {
    mkdirSync(join(archive, '2026-12-10-hu-012-registrar-orden'))

    expect(checkStoryCoverage(archive, join(root, 'no-existe'))).toEqual({
      checked: ['hu-012'],
      missing: ['hu-012'],
    })
  })

  it('lanza el error si una ruta existe pero no es una carpeta', () => {
    const file = join(root, 'archivo.txt')
    writeFileSync(file, 'x')

    expect(() => checkStoryCoverage(file, tests)).toThrow()
  })

  it('ignora una carpeta cuyo nombre termina en .spec.ts', () => {
    mkdirSync(join(archive, '2026-12-10-hu-012-registrar-orden'))
    mkdirSync(join(tests, 'hu-012-carpeta.spec.ts'))

    expect(checkStoryCoverage(archive, tests).missing).toEqual(['hu-012'])
  })
})
