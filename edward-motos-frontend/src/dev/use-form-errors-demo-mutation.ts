import { useMutation } from '@tanstack/react-query'
import { sendFormErrorsDemo } from './form-errors-demo.api.ts'

/**
 * Mutación de TanStack Query que envía el formulario de demostración.
 *
 * Usa `networkMode: 'always'`: con el modo por defecto, sin conexión TanStack Query pausa la
 * mutación sin llamar a la API, el formulario no muestra ningún error y se envía solo al volver la
 * red.
 *
 * @returns La mutación; `mutateAsync` entrega el resultado del envío.
 */
export function useFormErrorsDemoMutation() {
  return useMutation({
    mutationFn: (values: Record<string, string>) => sendFormErrorsDemo(values),
    networkMode: 'always',
  })
}
