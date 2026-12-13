import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { E2E_API_PORT } from '../support/entorno.ts'

/** La API llamada directamente, sin el proxy de Vite: para la web (puerto 5199) es otro origen. */
const API_DIRECTA = `http://localhost:${E2E_API_PORT}`

/**
 * Origen que la API no autoriza: la misma API vista por su dirección IP. Sirve como «otro sitio» sin
 * depender de la red, y al ser también local no entran en juego las restricciones de red del navegador.
 */
const ORIGEN_NO_AUTORIZADO = `http://127.0.0.1:${E2E_API_PORT}`

/** Lo que la página consigue leer de una petición: la respuesta, o el error si el navegador la bloquea. */
type Lectura = { estado: number; codigo?: string } | { error: string }

/**
 * Hace una petición desde la página, con credenciales, como la haría un script de ese origen.
 *
 * @param page - Página desde cuyo origen sale la petición.
 * @param ruta - Ruta de la API, desde `/api`.
 * @param escritura - `true` para un `POST` con JSON y `X-CSRF-Token`, que obliga a la consulta previa.
 * @returns El estado y el código de error que la página pudo leer, o el nombre del error si no pudo.
 */
function readFromPage(page: Page, ruta: string, escritura = false): Promise<Lectura> {
  return page.evaluate(
    async ({ url, escritura }) => {
      try {
        const respuesta = await fetch(url, {
          credentials: 'include',
          ...(escritura && {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'inventado' },
            body: '{}',
          }),
        })
        const cuerpo = (await respuesta.json()) as { codigo?: string }
        return { estado: respuesta.status, codigo: cuerpo.codigo }
      } catch (error) {
        return { error: (error as Error).name }
      }
    },
    { url: `${API_DIRECTA}${ruta}`, escritura },
  )
}

test.describe('HT-15: la API solo se puede usar desde el dominio autorizado (CORS)', () => {
  test('el origen autorizado lee las respuestas de la API', async ({ page }) => {
    await page.goto('/')

    expect(await readFromPage(page, '/api/health')).toEqual({ estado: 200 })
  })

  test('el origen autorizado supera la consulta previa y lee el error de una escritura', async ({ page }) => {
    await page.goto('/')

    expect(await readFromPage(page, '/api/v1/me', true)).toEqual({ estado: 401, codigo: 'NO_AUTENTICADO' })
  })

  test('otro origen no puede leer la respuesta de una lectura ni de una escritura', async ({ page }) => {
    await page.goto(`${ORIGEN_NO_AUTORIZADO}/api/health`)
    // Control: sin CORS la petición sí llega a la API, así que un fallo después se debe a CORS
    const tipoSinCors = await page.evaluate(
      async (url) => (await fetch(url, { mode: 'no-cors' })).type,
      `${API_DIRECTA}/api/health`,
    )
    expect(tipoSinCors).toBe('opaque')

    expect(await readFromPage(page, '/api/health')).toEqual({ error: 'TypeError' })
    expect(await readFromPage(page, '/api/v1/me', true)).toEqual({ error: 'TypeError' })
  })
})
