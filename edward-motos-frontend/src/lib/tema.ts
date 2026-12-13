import { useSyncExternalStore } from 'react'

const CLAVE = 'em_tema'
const oyentes = new Set<() => void>()

/**
 * Aplica el tema guardado a la raíz del documento; se llama una vez al arrancar.
 *
 * @returns Nada.
 */
export function applyStoredTheme(): void {
  document.documentElement.classList.add('em')
  document.documentElement.classList.toggle('oscuro', localStorage.getItem(CLAVE) === 'oscuro')
}

/**
 * Indica si el modo oscuro está activo.
 *
 * @returns `true` en modo oscuro.
 */
function readDarkMode(): boolean {
  return document.documentElement.classList.contains('oscuro')
}

/**
 * Suscribe un oyente a los cambios de tema.
 *
 * @param oyente - Función que se llama al cambiar.
 * @returns La función que cancela la suscripción.
 */
function subscribeTheme(oyente: () => void): () => void {
  oyentes.add(oyente)
  return () => oyentes.delete(oyente)
}

/**
 * Devuelve si el modo oscuro está activo y la función que alterna el tema (se guarda en el navegador).
 *
 * @returns `{ oscuro, toggleTheme }`.
 */
export function useTheme(): { oscuro: boolean; toggleTheme: () => void } {
  const oscuro = useSyncExternalStore(subscribeTheme, readDarkMode)
  return {
    oscuro,
    toggleTheme: () => {
      localStorage.setItem(CLAVE, oscuro ? 'claro' : 'oscuro')
      applyStoredTheme()
      oyentes.forEach((oyente) => oyente())
    },
  }
}
