import { describe, expect, it, vi } from 'vitest'
import { fetchHealth } from '../health.api.ts'

const INFORME_OK = { estado: 'ok', servicios: { postgresql: 'ok', mongodb: 'ok' } }
const INFORME_FALLO = { estado: 'error', servicios: { postgresql: 'ok', mongodb: 'error' } }

/**
 * Sustituye `fetch` por una función que devuelve una respuesta fija.
 *
 * @param body - Cuerpo de la respuesta (`null` para una respuesta sin cuerpo).
 * @param status - Estado HTTP de la respuesta; 200 por defecto.
 * @returns La función simulada que ocupa el lugar de `fetch`, para revisar cómo se la llamó.
 */
function stubFetchResponse(body: BodyInit | null, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(body, { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/**
 * Crea un `fetch` simulado que nunca responde, pero que respeta la señal: se rechaza con el motivo
 * de la cancelación, como hace el `fetch` real.
 *
 * @returns La función que ocupa el lugar de `fetch`.
 */
function stubFetchThatNeverResponds() {
  return (_url: string, init: { signal: AbortSignal }) =>
    new Promise<Response>((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason))
    })
}

/**
 * Crea un `fetch` simulado que responde de inmediato, pero cuyo cuerpo nunca termina de llegar:
 * la lectura se rechaza solo cuando se cancela la señal.
 *
 * @returns La función que ocupa el lugar de `fetch`.
 */
function stubFetchWithStalledBody() {
  return async (_url: string, init: { signal: AbortSignal }) =>
    ({
      json: () =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(init.signal.reason))
        }),
    }) as unknown as Response
}

describe('fetchHealth', () => {
  it('pide /api/health y devuelve el informe cuando todo está bien', async () => {
    const fetchMock = stubFetchResponse(JSON.stringify(INFORME_OK))

    await expect(fetchHealth()).resolves.toEqual(INFORME_OK)
    expect(fetchMock).toHaveBeenCalledWith('/api/health', { signal: expect.any(AbortSignal) })
  })

  it('cancela la petición de fetch cuando se cancela la señal de quien llama', async () => {
    const fetchMock = stubFetchResponse(JSON.stringify(INFORME_OK))
    const controller = new AbortController()

    await fetchHealth(controller.signal)
    const requestSignal: AbortSignal = fetchMock.mock.calls[0][1].signal

    expect(requestSignal.aborted).toBe(false)
    controller.abort()
    expect(requestSignal.aborted).toBe(true)
  })

  it('lanza «no respondió a tiempo» si fetch no responde antes del tiempo límite', async () => {
    vi.stubGlobal('fetch', stubFetchThatNeverResponds())

    await expect(fetchHealth(undefined, 20)).rejects.toThrow('La API no respondió a tiempo.')
  })

  it('lanza «no respondió a tiempo» si el cuerpo no termina de llegar antes del tiempo límite', async () => {
    vi.stubGlobal('fetch', stubFetchWithStalledBody())

    await expect(fetchHealth(undefined, 20)).rejects.toThrow('La API no respondió a tiempo.')
  })

  it('no vence el tiempo límite si la respuesta llega a tiempo', async () => {
    stubFetchResponse(JSON.stringify(INFORME_OK))

    await expect(fetchHealth(undefined, 1000)).resolves.toEqual(INFORME_OK)
  })

  it('la cancelación de quien llama sigue siendo AbortError aunque haya tiempo límite', async () => {
    vi.stubGlobal('fetch', stubFetchThatNeverResponds())
    const controller = new AbortController()

    const pending = fetchHealth(controller.signal)
    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('devuelve el informe de un 503 en lugar de lanzar', async () => {
    stubFetchResponse(JSON.stringify(INFORME_FALLO), 503)

    await expect(fetchHealth()).resolves.toEqual(INFORME_FALLO)
  })

  it('lanza si no hay respuesta de la API', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    await expect(fetchHealth()).rejects.toThrow('No se pudo contactar con la API.')
  })

  it('deja pasar el AbortError sin cambiarlo', async () => {
    const abort = new DOMException('Cancelada', 'AbortError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abort))

    await expect(fetchHealth()).rejects.toBe(abort)
  })

  it('deja pasar el AbortError también si la cancelación ocurre al leer el cuerpo', async () => {
    const abort = new DOMException('Cancelada', 'AbortError')
    const response = { json: vi.fn().mockRejectedValue(abort) } as unknown as Response
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))

    await expect(fetchHealth()).rejects.toBe(abort)
  })

  it('lanza si el cuerpo no es JSON (el proxy responde 500 vacío con la API apagada)', async () => {
    stubFetchResponse('', 500)

    await expect(fetchHealth()).rejects.toThrow('No se pudo contactar con la API.')
  })

  it('lanza si el cuerpo es JSON pero no tiene la forma de un informe', async () => {
    stubFetchResponse(JSON.stringify({ codigo: 'NO_ENCONTRADO', mensaje: 'No existe.' }), 404)

    await expect(fetchHealth()).rejects.toThrow('no tiene el formato de un informe de salud')
  })

  it('lanza si un servicio trae un estado desconocido', async () => {
    stubFetchResponse(JSON.stringify({ estado: 'ok', servicios: { postgresql: 'ok', mongodb: 'caido' } }))

    await expect(fetchHealth()).rejects.toThrow('no tiene el formato de un informe de salud')
  })
})
