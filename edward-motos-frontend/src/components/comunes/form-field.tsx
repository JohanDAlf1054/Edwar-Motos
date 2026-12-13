import { useId, type ReactNode } from 'react'
import {
  useController,
  type Control,
  type ControllerRenderProps,
  type FieldPath,
  type FieldValues,
} from 'react-hook-form'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { listErrorMessages } from './error-messages.ts'

/** Lo que `FormField` entrega al control: el enlace con el formulario, el bloqueo y los atributos del error. */
export type FormControlProps<TValues extends FieldValues, TName extends FieldPath<TValues>> = ControllerRenderProps<
  TValues,
  TName
> & {
  id: string
  readOnly: boolean
  'aria-invalid': boolean
  'aria-describedby': string | undefined
}

/** Propiedades de `FormField`. */
type FormFieldProps<TValues extends FieldValues, TName extends FieldPath<TValues>, TOutput> = {
  control: Control<TValues, unknown, TOutput>
  name: TName
  label: string
  children: (controlProps: FormControlProps<TValues, TName>) => ReactNode
}

/**
 * Campo de un formulario con su etiqueta y, cuando tiene errores, el resaltado en rojo y los mensajes
 * debajo, también en rojo (RNF20). El control llega como función para que sirva cualquiera (texto,
 * contraseña y, más adelante, listas o casillas). El campo debe tener su valor en `defaultValues`.
 *
 * Mientras el formulario se envía, el control queda bloqueado con `readOnly` y no con `disabled`, que
 * le quitaría el foco e impediría llevarlo al campo que rechace la API. Un control nuevo debe aplicar
 * ese `readOnly`.
 *
 * @param props - Propiedades del campo.
 * @param props.control - `control` del formulario (`useForm`).
 * @param props.name - Nombre del campo, con puntos si está anidado (`vehiculo.placa`).
 * @param props.label - Texto de la etiqueta.
 * @param props.children - Dibuja el control con las propiedades que recibe.
 * @returns La etiqueta, el control y, si hay errores, sus mensajes asociados con `aria-describedby`;
 * un mensaje largo sin espacios se parte para no salirse de la pantalla.
 */
export function FormField<TValues extends FieldValues, TName extends FieldPath<TValues>, TOutput = TValues>({
  control,
  name,
  label,
  children,
}: FormFieldProps<TValues, TName, TOutput>) {
  const { field, fieldState, formState } = useController<TValues, TName, TOutput>({ control, name })
  const { isSubmitting } = formState
  const id = useId()
  const errorId = `${id}-error`
  const messages = listErrorMessages(fieldState.error)

  return (
    <Field
      data-invalid={fieldState.invalid}
      data-disabled={isSubmitting}
      className="data-[disabled=true]:[&_input]:bg-input/50 data-[disabled=true]:[&_input]:opacity-50"
    >
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children({
        ...field,
        id,
        readOnly: isSubmitting,
        'aria-invalid': fieldState.invalid,
        'aria-describedby': messages.length > 0 ? errorId : undefined,
      })}
      <FieldError id={errorId} className="wrap-anywhere" errors={messages.map((message) => ({ message }))} />
    </Field>
  )
}
