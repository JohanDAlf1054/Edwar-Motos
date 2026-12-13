import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/**
 * Registra los errores de consola y las excepciones de la página, para comprobar que una
 * pantalla correcta no deja ninguno.
 *
 * @param page - Página que se vigila.
 * @returns El arreglo donde se van acumulando los mensajes de error.
 */
function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  return errors
}

test.describe('Página de salud (GET /api/health)', () => {
  test('muestra la API, PostgreSQL y MongoDB operativos, sin errores de consola', async ({ page }) => {
    const errors = collectConsoleErrors(page)

    await page.goto('/')

    await expect(page.getByText('Estado del sistema')).toBeVisible()
    await expect(page.getByRole('listitem').filter({ hasText: 'PostgreSQL' })).toContainText('Operativo')
    await expect(page.getByRole('listitem').filter({ hasText: 'MongoDB' })).toContainText('Operativo')
    // Tres insignias «Operativo»: una por servicio y la del estado general
    await expect(page.getByText('Operativo')).toHaveCount(3)
    expect(errors).toEqual([])
  })

  test('cabe en el ancho del dispositivo, sin desplazamiento horizontal', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('listitem').filter({ hasText: 'MongoDB' })).toBeVisible()

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeInViewport()
  })

  test('con un servicio caído (503) marca ese servicio «Con fallo» y el otro «Operativo»', async ({ page }) => {
    await page.route('**/api/health', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ estado: 'error', servicios: { postgresql: 'ok', mongodb: 'error' } }),
      }),
    )

    await page.goto('/')

    await expect(page.getByRole('listitem').filter({ hasText: 'MongoDB' })).toContainText('Con fallo')
    await expect(page.getByRole('listitem').filter({ hasText: 'PostgreSQL' })).toContainText('Operativo')
  })

  test('con la API inalcanzable muestra el aviso y «Reintentar» recupera el informe', async ({ page }) => {
    let reachable = false
    await page.route('**/api/health', (route) => (reachable ? route.continue() : route.abort('connectionrefused')))

    await page.goto('/')
    await expect(page.getByRole('alert')).toContainText('No se pudo contactar con la API.')

    reachable = true
    await page.getByRole('button', { name: 'Reintentar' }).click()

    await expect(page.getByRole('listitem').filter({ hasText: 'PostgreSQL' })).toContainText('Operativo')
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
})
