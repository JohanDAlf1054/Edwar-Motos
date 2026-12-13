import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

const URL_DEMO = '/dev/formularios'
const RUTA_ENVIO = '**/api/v1/dev/formularios'
const ETIQUETAS = ['Nombre', 'Correo', 'Contraseña nueva']

/**
 * Lee una propiedad de estilo ya calculada por el navegador.
 *
 * @param element - Elemento que se consulta.
 * @param property - Propiedad CSS, como `border-top-color`.
 * @returns El valor calculado.
 */
function readStyle(element: Locator, property: string): Promise<string> {
  return element.evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property)
}

/**
 * Llena el formulario con valores que pasan la validación de la web y lo envía.
 *
 * @param page - Página con la demostración abierta.
 * @returns Una promesa que se resuelve al hacer clic en «Enviar».
 */
async function submitValidForm(page: Page): Promise<void> {
  await page.getByLabel('Nombre').fill('Marta')
  await page.getByLabel('Correo').fill('marta@ejemplo.com')
  await page.getByLabel('Contraseña nueva').fill('Segura.2026')
  await page.getByRole('button', { name: 'Enviar' }).click()
}

/**
 * Simula el 400 `VALIDACION` de la API en el envío de la demostración.
 *
 * @param page - Página donde se intercepta la petición.
 * @param errores - Errores por campo que devuelve la respuesta simulada.
 * @returns Una promesa que se resuelve cuando la intercepción está lista.
 */
async function mockValidationError(page: Page, errores: { campo: string; mensaje: string }[]): Promise<void> {
  await page.route(RUTA_ENVIO, (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ codigo: 'VALIDACION', mensaje: 'Los datos enviados no son válidos.', errores }),
    }),
  )
}

test.describe('Errores de formulario (HT-20, RNF20)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(URL_DEMO)
    await expect(page.getByRole('heading', { name: 'Demostración de errores de formulario' })).toBeVisible()
  })

  test('resalta en rojo cada campo inválido y muestra debajo su mensaje en español', async ({ page }) => {
    let requests = 0
    page.on('request', (request) => {
      if (request.url().includes('/api/v1/dev/formularios')) requests += 1
    })
    const nombre = page.getByLabel('Nombre')
    const borderBefore = await readStyle(page.getByLabel('Correo'), 'border-top-color')
    await page.getByLabel('Contraseña nueva').fill('abc')

    await page.getByRole('button', { name: 'Enviar' }).click()

    await expect(nombre).toHaveAccessibleDescription(/^Demasiado pequeño/)
    await expect(page.getByLabel('Correo')).toHaveAccessibleDescription(/correo electrónico/)
    await expect(page.getByRole('listitem')).toHaveCount(4)
    await expect(nombre).toBeFocused()
    expect(requests).toBe(0)

    // Borde, etiqueta y mensaje en el mismo rojo, también en el campo que tiene el foco
    for (const etiqueta of ETIQUETAS) {
      const input = page.getByLabel(etiqueta)
      const message = page.locator(`[id="${await input.getAttribute('aria-describedby')}"]`)
      const red = await readStyle(message, 'color')
      await expect.poll(() => readStyle(input, 'border-top-color')).toBe(red)
      expect(red).not.toBe(borderBefore)
      expect(await readStyle(page.getByText(etiqueta, { exact: true }), 'color')).toBe(red)

      const inputBox = await input.boundingBox()
      const messageBox = await message.boundingBox()
      expect(messageBox!.y).toBeGreaterThanOrEqual(inputBox!.y + inputBox!.height)
    }
  })

  test('quita el error del campo que se corrige y conserva los demás', async ({ page }) => {
    await page.getByRole('button', { name: 'Enviar' }).click()
    await expect(page.getByLabel('Nombre')).toHaveAttribute('aria-invalid', 'true')

    await page.getByLabel('Nombre').fill('Marta')

    await expect(page.getByLabel('Nombre')).toHaveAttribute('aria-invalid', 'false')
    await expect(page.getByLabel('Nombre')).not.toHaveAttribute('aria-describedby')
    await expect(page.getByLabel('Correo')).toHaveAttribute('aria-invalid', 'true')
  })

  test('pone en su campo los errores de la API y como general el que no tiene campo', async ({ page }) => {
    await mockValidationError(page, [
      { campo: 'correo', mensaje: 'Ese correo no se admite.' },
      { campo: 'contrasena', mensaje: 'Contraseña rechazada.' },
      { campo: 'cuerpo', mensaje: 'La petición no es válida.' },
    ])

    await submitValidForm(page)

    await expect(page.getByLabel('Correo')).toHaveAccessibleDescription('Ese correo no se admite.')
    await expect(page.getByLabel('Contraseña nueva')).toHaveAccessibleDescription('Contraseña rechazada.')
    await expect(page.getByRole('alert').filter({ hasText: 'La petición no es válida.' })).toBeVisible()
    await expect(page.getByLabel('Nombre')).toHaveAttribute('aria-invalid', 'false')
    await expect(page.getByLabel('Correo')).toBeFocused()
    await expect(page.getByLabel('Correo')).toHaveValue('marta@ejemplo.com')

    // Corregir un campo rechazado por la API quita su error y no el del otro
    await page.getByLabel('Correo').fill('otra@ejemplo.com')

    await expect(page.getByLabel('Correo')).toHaveAttribute('aria-invalid', 'false')
    await expect(page.getByText('Ese correo no se admite.')).toHaveCount(0)
    await expect(page.getByLabel('Contraseña nueva')).toHaveAccessibleDescription('Contraseña rechazada.')
  })

  test('muestra como error general el 401 real de la API', async ({ page }) => {
    const response = page.waitForResponse(RUTA_ENVIO)

    await submitValidForm(page)

    const cuerpo = (await (await response).json()) as { codigo: string; mensaje: string }
    expect(cuerpo.codigo).toBe('NO_AUTENTICADO')
    await expect(page.getByRole('alert')).toHaveText(cuerpo.mensaje)
    await expect(page.getByLabel('Nombre')).toHaveAttribute('aria-invalid', 'false')
  })

  test('bloquea el formulario mientras se envía y conserva el foco del teclado', async ({ page }) => {
    let requests = 0
    let release = (): void => {}
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(RUTA_ENVIO, async (route) => {
      requests += 1
      await released
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ codigo: 'CONFLICTO', mensaje: 'Ya existe.' }),
      })
    })
    await page.getByLabel('Nombre').fill('Marta')
    await page.getByLabel('Correo').fill('marta@ejemplo.com')
    await page.getByLabel('Contraseña nueva').fill('Segura.2026')
    const button = page.getByRole('button', { name: 'Enviar' })
    await button.focus()

    await page.keyboard.press('Enter')

    for (const etiqueta of ETIQUETAS) {
      await expect(page.getByLabel(etiqueta)).not.toBeEditable()
    }
    await expect(button).toHaveAttribute('aria-disabled', 'true')
    await expect(button).toBeFocused()
    // Ni otro Enter en el botón ni uno en un campo vuelven a enviar
    await page.keyboard.press('Enter')
    await page.getByLabel('Nombre').press('Enter')
    await button.focus()

    release()

    await expect(page.getByRole('alert')).toHaveText('Ya existe.')
    await expect(page.getByLabel('Nombre')).toBeEditable()
    await expect(button).toBeFocused()
    expect(requests).toBe(1)
  })

  test('retira «Formulario enviado.» al cambiar un campo', async ({ page }) => {
    await page.route(RUTA_ENVIO, (route) => route.fulfill({ status: 204 }))
    await submitValidForm(page)
    await expect(page.getByRole('status')).toHaveText('Formulario enviado.')

    await page.getByLabel('Nombre').fill('')

    await expect(page.getByRole('status')).toHaveCount(0)
    await expect(page.getByLabel('Nombre')).toHaveAttribute('aria-invalid', 'true')
  })

  test('parte un mensaje largo sin espacios en lugar de salirse de la pantalla', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    const largo = 'x'.repeat(120)
    await mockValidationError(page, [
      { campo: 'correo', mensaje: largo },
      { campo: 'cuerpo', mensaje: largo },
    ])

    await submitValidForm(page)

    await expect(page.getByRole('alert')).toHaveCount(2)
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  })

  test('cabe en el ancho del dispositivo con los errores a la vista', async ({ page }) => {
    await page.getByLabel('Contraseña nueva').fill('abc')
    await page.getByRole('button', { name: 'Enviar' }).click()
    await expect(page.getByRole('listitem')).toHaveCount(4)

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  })
})
