import { describe, expect, it } from 'vitest'
import { DEFAULT_API_PROXY_TARGET, getApiProxyTarget } from '../vite.proxy.ts'

describe('getApiProxyTarget', () => {
  it('usa localhost:3000 cuando la variable no existe', () => {
    expect(getApiProxyTarget({})).toBe('http://localhost:3000')
    expect(DEFAULT_API_PROXY_TARGET).toBe('http://localhost:3000')
  })

  it.each(['', '   ', '\t\n'])('usa el valor por defecto con la variable vacía o en blanco (%j)', (valor) => {
    expect(getApiProxyTarget({ API_PROXY_TARGET: valor })).toBe(DEFAULT_API_PROXY_TARGET)
  })

  it('devuelve la dirección indicada', () => {
    expect(getApiProxyTarget({ API_PROXY_TARGET: 'http://localhost:3999' })).toBe('http://localhost:3999')
    expect(getApiProxyTarget({ API_PROXY_TARGET: 'https://api.ejemplo.com' })).toBe('https://api.ejemplo.com')
  })

  it('quita los espacios en los extremos', () => {
    expect(getApiProxyTarget({ API_PROXY_TARGET: '  http://localhost:3999  ' })).toBe('http://localhost:3999')
  })

  it.each(['localhost:3999', 'no es una url', '//localhost:3999', 'http://'])(
    'lanza un error si no es una URL válida (%j)',
    (valor) => {
      expect(() => getApiProxyTarget({ API_PROXY_TARGET: valor })).toThrow(/API_PROXY_TARGET/)
    },
  )

  it('acepta una barra final, que no es una ruta, y la quita', () => {
    expect(getApiProxyTarget({ API_PROXY_TARGET: 'http://localhost:3999/' })).toBe('http://localhost:3999')
  })

  it.each([
    ['HTTP://LOCALHOST:3999', 'http://localhost:3999'],
    ['http:127.0.0.1:3998', 'http://127.0.0.1:3998'],
    ['http://localhost:03999', 'http://localhost:3999'],
    ['http://localhost:3999\\', 'http://localhost:3999'],
    ['http://local\nhost:3999', 'http://localhost:3999'],
    ['http://[::1]:3999', 'http://[::1]:3999'],
    ['https://api.ejemplo.com:443', 'https://api.ejemplo.com'],
  ])('devuelve la URL normalizada y no el texto escrito (%j)', (valor, esperado) => {
    const target = getApiProxyTarget({ API_PROXY_TARGET: valor })
    expect(target).toBe(esperado)
    expect(target).toBe(new URL(target).origin)
  })

  it.each(['http://user:pass@localhost:3999', 'http://user@localhost:3999'])(
    'lanza un error si la URL lleva usuario o contraseña (%j)',
    (valor) => {
      expect(() => getApiProxyTarget({ API_PROXY_TARGET: valor })).toThrow(/usuario/)
    },
  )

  it('lanza un error con el puerto 0', () => {
    expect(() => getApiProxyTarget({ API_PROXY_TARGET: 'http://localhost:0' })).toThrow(/puerto/)
  })

  it.each(['http://localhost:3999/api', 'http://localhost:3999/v1/', 'http://localhost:3999?x=1', 'http://localhost:3999/#a'])(
    'lanza un error si la URL lleva ruta, parámetros o fragmento (%j)',
    (valor) => {
      expect(() => getApiProxyTarget({ API_PROXY_TARGET: valor })).toThrow(/ruta/)
    },
  )

  it.each(['ftp://localhost:3999', 'file:///tmp/api', 'javascript:alert(1)'])(
    'lanza un error si el protocolo no es http ni https (%j)',
    (valor) => {
      expect(() => getApiProxyTarget({ API_PROXY_TARGET: valor })).toThrow(/http/)
    },
  )
})
