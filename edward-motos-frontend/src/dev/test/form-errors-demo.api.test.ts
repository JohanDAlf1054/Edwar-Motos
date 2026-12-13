import { afterEach, describe, expect, it, vi } from 'vitest'
import { FORM_ERRORS_DEMO_TIMEOUT_MS, FORM_ERRORS_DEMO_URL, sendFormErrorsDemo } from '../form-errors-demo.api.ts'

const VALORES = { nombre: 'Marta' }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('sendFormErrorsDemo', () => {
  it('envía los valores como JSON, con tiempo límite, y da el envío por aceptado con un 2xx', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    const timeout = vi.spyOn(AbortSignal, 'timeout')

    await expect(sendFormErrorsDemo(VALORES)).resolves.toEqual({ aceptado: true })

    expect(timeout).toHaveBeenCalledWith(FORM_ERRORS_DEMO_TIMEOUT_MS)
    expect(fetchMock).toHaveBeenCalledWith(
      FORM_ERRORS_DEMO_URL,
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(VALORES),
      }),
    )
  })

  it('entrega el cuerpo de una respuesta de error', async () => {
    const cuerpo = { codigo: 'NO_AUTENTICADO', mensaje: 'Inicia sesión.' }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(cuerpo), { status: 401 })))

    await expect(sendFormErrorsDemo(VALORES)).resolves.toEqual({ aceptado: false, cuerpo })
  })

  it('rechaza sin cuerpo si la respuesta de error no es JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 502 })))

    await expect(sendFormErrorsDemo(VALORES)).resolves.toEqual({ aceptado: false, cuerpo: undefined })
  })

  it('rechaza sin cuerpo si no hay respuesta', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    await expect(sendFormErrorsDemo(VALORES)).resolves.toEqual({ aceptado: false, cuerpo: undefined })
  })
})
