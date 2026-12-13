import { useFormState, type Control, type FieldValues } from 'react-hook-form'
import { FieldError } from '@/components/ui/field'
import { listErrorMessages } from './error-messages.ts'

/**
 * Error general de un formulario, en rojo: los rechazos que no corresponden a ninguno de sus campos
 * (`root.server`, que llena `applyServerErrors`). React Hook Form lo borra en el siguiente envío.
 *
 * @param props - Propiedades del componente.
 * @param props.control - `control` del formulario (`useForm`).
 * @returns Los mensajes, o nada si no hay error general; un texto largo sin espacios se parte.
 */
export function FormError<TValues extends FieldValues, TOutput = TValues>({
  control,
}: {
  control: Control<TValues, unknown, TOutput>
}) {
  const { errors } = useFormState<TValues, TOutput>({ control })
  const messages = listErrorMessages(errors.root?.server)

  return <FieldError className="wrap-anywhere" errors={messages.map((message) => ({ message }))} />
}
