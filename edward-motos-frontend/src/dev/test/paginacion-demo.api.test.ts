import { describe, expect, it, vi } from 'vitest'
import { fetchDemoList } from '../paginacion-demo.api.ts'

const PAGINA = { registros: [{ id: 1, nombre: 'Registro 1' }], total: 1, pagina: 1, tamano: 10 }

/**
 * Sustituye `fetch` por uno que responde lo indicado.
 *
 * @param cuerpo - Cuerpo de la respuesta, como texto.
 * @param status - Estado HTTP.
 * @returns El espía de `fetch`.
 */
function stubResponse(cuerpo: string, status = 200) {
  const fetchSpy = vi.fn().mockResolvedValue(new Response(cuerpo, { status }))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

describe('fetchDemoList', () => {
  it('pide la página y el tamaño y devuelve el listado', async () => {
    const fetchSpy = stubResponse(JSON.stringify(PAGINA))

    await expect(fetchDemoList({ pagina: 2, tamano: 15 })).resolves.toEqual(PAGINA)
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/dev/listados?pagina=2&tamano=15', { signal: undefined })
  })

  it('codifica la búsqueda', async () => {
    const fetchSpy = stubResponse(JSON.stringify(PAGINA))

    await fetchDemoList({ pagina: 1, tamano: 10, busqueda: 'a&b c' })

    expect(fetchSpy.mock.calls[0][0]).toBe('/api/v1/dev/listados?pagina=1&tamano=10&busqueda=a%26b+c')
  })

  it('con un error de la API lanza su mensaje', async () => {
    stubResponse(JSON.stringify({ codigo: 'NO_AUTENTICADO', mensaje: 'Inicia sesión para continuar.' }), 401)

    await expect(fetchDemoList({ pagina: 1, tamano: 10 })).rejects.toThrow('Inicia sesión para continuar.')
  })

  it('con un error sin cuerpo legible lanza un mensaje genérico', async () => {
    stubResponse('<html>502</html>', 502)

    await expect(fetchDemoList({ pagina: 1, tamano: 10 })).rejects.toThrow('No se pudo consultar el listado.')
  })

  it.each(['no es json', JSON.stringify({ registros: [], total: 0 })])(
    'rechaza una respuesta 200 que no es un listado: %s',
    async (cuerpo) => {
      stubResponse(cuerpo)

      await expect(fetchDemoList({ pagina: 1, tamano: 10 })).rejects.toThrow(
        'La respuesta de la API no tiene el formato de un listado.',
      )
    },
  )

  it('sin respuesta dice que no se pudo contactar con la API', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fallo de red')))

    await expect(fetchDemoList({ pagina: 1, tamano: 10 })).rejects.toThrow('No se pudo contactar con la API.')
  })

  it('deja pasar la cancelación que llega mientras lee el cuerpo', async () => {
    const control = new AbortController()
    const cancelacion = new DOMException('cancelada', 'AbortError')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => {
          control.abort()
          return Promise.reject(cancelacion)
        },
      }),
    )

    await expect(fetchDemoList({ pagina: 1, tamano: 10 }, control.signal)).rejects.toBe(cancelacion)
  })

  it('deja pasar la cancelación sin modificarla', async () => {
    const cancelacion = new DOMException('cancelada', 'AbortError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(cancelacion))
    const control = new AbortController()
    control.abort()

    await expect(fetchDemoList({ pagina: 1, tamano: 10 }, control.signal)).rejects.toBe(cancelacion)
  })
})
