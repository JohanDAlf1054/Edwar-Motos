import { createContext, useContext } from 'react'

/** Muestra un mensaje breve de confirmación. */
export type ShowToast = (mensaje: string) => void

export const ToastContext = createContext<ShowToast>(() => undefined)

/**
 * Devuelve la función que muestra un mensaje de confirmación.
 *
 * @returns La función `showToast`.
 */
export function useToast(): ShowToast {
  return useContext(ToastContext)
}
