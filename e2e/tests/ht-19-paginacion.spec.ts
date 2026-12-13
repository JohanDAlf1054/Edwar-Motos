import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/** Registros del listado simulado, el más reciente primero. */
const REGISTROS = Array.from({ length: 45 }, (_, indice) => ({ id: 45 - indice, nombre: `Registro ${45 - indice}` }))

/**
 * Simula la ruta de la demostración (que no existe en la API) como lo hará un listado real: filtra por la
 * búsqueda antes de paginar y devuelve el total de lo filtrado.
 *
 * @param page - Página cuyas peticiones se interceptan.
 * @returns Las query strings pedidas, en orden, que se van acumulando.
 */
async function mockList(page: Page): Promise<string[]> {
  const peticiones: string[] = []
  await page.route('**/api/v1/dev/listados**', async (route) => {
    const url = new URL(route.request().url())
    peticiones.push(url.search)
    const pagina = Number(url.searchParams.get('pagina'))
    const tamano = Number(url.searchParams.get('tamano'))
    const busqueda = url.searchParams.get('busqueda')
    const filtrados = busqueda ? REGISTROS.filter((registro) => registro.nombre.includes(busqueda)) : REGISTROS
    await route.fulfill({
      json: {
        registros: filtrados.slice((pagina - 1) * tamano, pagina * tamano),
        total: filtrados.length,
        pagina,
        tamano,
      },
    })
  })
  return peticiones
}

test.describe('Paginación de listados (HT-19)', () => {
  test('muestra los 10 más recientes y «Página 1 de 5», y avanza y retrocede', async ({ page }) => {
    await mockList(page)
    await page.goto('/dev/listados')

    await expect(page.getByText('Página 1 de 5')).toBeVisible()
    await expect(page.getByRole('listitem')).toHaveCount(10)
    await expect(page.getByRole('listitem').first()).toHaveText('Registro 45')
    await expect(page.getByRole('button', { name: 'Anterior' })).toBeDisabled()

    await page.getByRole('button', { name: 'Siguiente' }).click()
    await expect(page.getByText('Página 2 de 5')).toBeVisible()
    await expect(page.getByRole('listitem').first()).toHaveText('Registro 35')
    await expect(page).toHaveURL(/\?pagina=2$/)

    await page.getByRole('button', { name: 'Anterior' }).click()
    await expect(page.getByRole('listitem').first()).toHaveText('Registro 45')
  })

  test('con 30 por página muestra 30 y «Página 1 de 2», también desde una página avanzada', async ({ page }) => {
    await mockList(page)
    await page.goto('/dev/listados?pagina=3')
    await expect(page.getByText('Página 3 de 5')).toBeVisible()

    await page.getByLabel('Registros por página').selectOption('30')

    await expect(page.getByText('Página 1 de 2')).toBeVisible()
    await expect(page.getByRole('listitem')).toHaveCount(30)
  })

  test('al recargar conserva la página y el tamaño', async ({ page }) => {
    await mockList(page)
    await page.goto('/dev/listados')
    await page.getByLabel('Registros por página').selectOption('15')
    await page.getByRole('button', { name: 'Siguiente' }).click()
    await expect(page.getByText('Página 2 de 3')).toBeVisible()

    await page.reload()

    await expect(page.getByText('Página 2 de 3')).toBeVisible()
    await expect(page.getByLabel('Registros por página')).toHaveValue('15')
    await expect(page.getByRole('listitem').first()).toHaveText('Registro 30')
  })

  test('con valores inválidos en la dirección usa los de por defecto sin enviarlos a la API', async ({ page }) => {
    const peticiones = await mockList(page)
    await page.goto('/dev/listados?pagina=0&tamano=25')

    await expect(page.getByText('Página 1 de 5')).toBeVisible()
    // En desarrollo, StrictMode monta dos veces y la petición puede salir repetida: importa que ninguna sea otra
    expect([...new Set(peticiones)]).toEqual(['?pagina=1&tamano=10'])
  })

  test('con una página fuera de rango muestra la última, y «Atrás» no vuelve a ella', async ({ page }) => {
    await mockList(page)
    await page.goto('/')
    await page.goto('/dev/listados?pagina=99')

    await expect(page.getByText('Página 5 de 5')).toBeVisible()
    await expect(page.getByRole('listitem')).toHaveCount(5)
    await expect(page).toHaveURL(/\?pagina=5$/)

    await page.goBack()
    await expect(page).toHaveURL(/\/$/)
  })

  test('envía la búsqueda de la dirección y pagina sobre lo filtrado', async ({ page }) => {
    await mockList(page)
    await page.goto('/dev/listados?busqueda=Registro%204')

    // «Registro 4» y los seis de «Registro 40» a «Registro 45»
    await expect(page.getByText('Página 1 de 1')).toBeVisible()
    await expect(page.getByText('7 registros')).toBeVisible()
  })

  test('cabe en el ancho del dispositivo y sus controles miden al menos 44 px', async ({ page }) => {
    await mockList(page)
    await page.goto('/dev/listados')
    await expect(page.getByText('Página 1 de 5')).toBeVisible()

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBe(0)
    for (const control of [
      page.getByLabel('Registros por página'),
      page.getByRole('button', { name: 'Anterior' }),
      page.getByRole('button', { name: 'Siguiente' }),
    ]) {
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    }
  })

  test('avisa «Cargando…» mientras llega la página pedida', async ({ page }) => {
    await mockList(page)
    await page.goto('/dev/listados')
    await expect(page.getByText('Página 1 de 5')).toBeVisible()
    let release = () => {}
    const pendiente = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/api/v1/dev/listados**', async (route) => {
      await pendiente
      await route.fallback()
    })

    await page.getByRole('button', { name: 'Siguiente' }).click()

    await expect(page.getByText('Cargando…')).toBeVisible()
    await expect(page.getByRole('listitem').first()).toHaveText('Registro 45')
    release()
    await expect(page.getByRole('listitem').first()).toHaveText('Registro 35')
    await expect(page.getByText('Cargando…')).toHaveCount(0)
  })

  test('si falla el cambio de página, los controles permiten volver', async ({ page }) => {
    await mockList(page)
    await page.goto('/dev/listados')
    await expect(page.getByText('Página 1 de 5')).toBeVisible()
    await page.route('**/api/v1/dev/listados?pagina=2**', (route) =>
      route.fulfill({ status: 500, json: { codigo: 'ERROR_INTERNO', mensaje: 'Ocurrió un error inesperado.' } }),
    )

    await page.getByRole('button', { name: 'Siguiente' }).click()

    await expect(page.getByRole('alert')).toHaveText('Ocurrió un error inesperado.')
    await expect(page.getByText('Página 2 de 5')).toBeVisible()
    await page.getByRole('button', { name: 'Anterior' }).click()
    await expect(page.getByRole('listitem').first()).toHaveText('Registro 45')
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

  test('con el teclado, llegar a la última página no pierde el foco', async ({ page }) => {
    await mockList(page)
    await page.goto('/dev/listados?pagina=4')
    await expect(page.getByText('Página 4 de 5')).toBeVisible()
    const siguiente = page.getByRole('button', { name: 'Siguiente' })

    await siguiente.focus()
    await page.keyboard.press('Enter')

    await expect(page.getByText('Página 5 de 5')).toBeVisible()
    await expect(siguiente).toBeDisabled()
    await expect(siguiente).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\?pagina=5$/)
  })

  test('a 320 px, un texto largo sin espacios no desplaza la pantalla de lado', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    const largo = 'x'.repeat(300)
    await page.route('**/api/v1/dev/listados**', (route) =>
      route.fulfill({ json: { registros: [{ id: 1, nombre: largo }], total: 1, pagina: 1, tamano: 10 } }),
    )
    await page.goto('/dev/listados')
    await expect(page.getByRole('listitem')).toHaveText(largo)
    /**
     * Mide cuánto sobresale la página por el lado.
     *
     * @returns Los píxeles de desplazamiento horizontal.
     */
    function measureOverflow() {
      return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    }
    expect(await measureOverflow()).toBe(0)

    await page.route('**/api/v1/dev/listados**', (route) =>
      route.fulfill({ status: 500, json: { codigo: 'ERROR_INTERNO', mensaje: largo } }),
    )
    await page.reload()
    await expect(page.getByRole('alert')).toHaveText(largo)
    expect(await measureOverflow()).toBe(0)
  })

  test('sin simulación, la API real rechaza la ruta y la pantalla muestra el error', async ({ page }) => {
    await page.goto('/dev/listados')

    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible()
  })
})
