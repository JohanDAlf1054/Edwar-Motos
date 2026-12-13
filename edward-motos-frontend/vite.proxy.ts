/** Dirección de la API en desarrollo cuando no se define `API_PROXY_TARGET`. */
export const DEFAULT_API_PROXY_TARGET = 'http://localhost:3000'

/**
 * Obtiene la dirección a la que el servidor de Vite reenvía las peticiones de `/api`.
 * Las pruebas de extremo a extremo la cambian con `API_PROXY_TARGET` para apuntar a su
 * propia instancia de la API, sin tocar la del desarrollo diario.
 *
 * @param env - Variables de entorno (normalmente `process.env`).
 * @returns El origen normalizado de `API_PROXY_TARGET` (`protocolo://host:puerto`, sin barra
 * final, con el protocolo y el host en minúsculas) o, si falta o está vacía,
 * `http://localhost:3000`. Se devuelve la URL ya normalizada y no el texto escrito, para que
 * el proxy reciba exactamente lo que se validó.
 * @throws {Error} Si `API_PROXY_TARGET` no es una URL con protocolo `http` o `https`; si trae
 * una ruta (`http://localhost:3999/api`, que el proxy usaría como prefijo y duplicaría `/api`),
 * parámetros o fragmento; si trae usuario o contraseña; o si el puerto es 0. Es mejor fallar
 * al arrancar que reenviar las peticiones a un destino equivocado.
 */
export function getApiProxyTarget(env: Record<string, string | undefined>): string {
  const target = env.API_PROXY_TARGET?.trim()
  if (!target) return DEFAULT_API_PROXY_TARGET

  let url: URL
  try {
    url = new URL(target)
  } catch {
    throw new Error(`API_PROXY_TARGET no es una URL válida: «${target}».`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`API_PROXY_TARGET debe empezar por http:// o https://: «${target}».`)
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`API_PROXY_TARGET no debe llevar ruta, parámetros ni fragmento: «${target}».`)
  }
  if (url.username || url.password) {
    throw new Error('API_PROXY_TARGET no debe llevar usuario ni contraseña.')
  }
  if (url.port === '0') {
    throw new Error(`API_PROXY_TARGET lleva un puerto no válido: «${target}».`)
  }
  return url.origin
}
