import type { ReactNode } from 'react'
import { useFormState, type Control, type FieldValues } from 'react-hook-form'
import { Button } from '@/components/ui/button'

/**
 * Botón de envío de un formulario, inactivo mientras se envía para que no se envíe dos veces. Sigue
 * recibiendo el foco (`focusableWhenDisabled`, con `aria-disabled` en lugar de `disabled`): un botón
 * deshabilitado lo perdería y quien usa el teclado quedaría al principio de la página.
 *
 * @param props - Propiedades del botón.
 * @param props.control - `control` del formulario (`useForm`).
 * @param props.children - Texto del botón.
 * @returns El botón de envío.
 */
export function FormSubmitButton<TValues extends FieldValues, TOutput = TValues>({
  control,
  children,
}: {
  control: Control<TValues, unknown, TOutput>
  children: ReactNode
}) {
  const { isSubmitting } = useFormState<TValues, TOutput>({ control })

  return (
    <Button
      type="submit"
      disabled={isSubmitting}
      focusableWhenDisabled
      className="data-disabled:cursor-not-allowed data-disabled:opacity-50"
    >
      {children}
    </Button>
  )
}
