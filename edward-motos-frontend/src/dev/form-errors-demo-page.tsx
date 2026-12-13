import { contrasenaNuevaSchema, createStrictObjectSchema, createTextSchema } from '@edwar-motos/shared'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useFormState } from 'react-hook-form'
import { z } from 'zod'
import { FormError } from '@/components/comunes/form-error.tsx'
import { FormField } from '@/components/comunes/form-field.tsx'
import { FormSubmitButton } from '@/components/comunes/form-submit-button.tsx'
import { FieldGroup } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { applyServerErrors } from '@/lib/apply-server-errors.ts'
import { useFormErrorsDemoMutation } from './use-form-errors-demo-mutation.ts'

// No va en @edwar-motos/shared porque no es la entrada de ninguna ruta real de la API
const demoSchema = createStrictObjectSchema({
  nombre: createTextSchema({ max: 60 }),
  correo: z.email().max(120),
  contrasena: contrasenaNuevaSchema,
})

type ValoresDemo = z.infer<typeof demoSchema>

/** Campos en el orden en que aparecen: el primero con error de la API recibe el foco. */
const CAMPOS = ['nombre', 'correo', 'contrasena'] as const

/**
 * Pantalla de demostración de los errores de formulario (HT-20, RNF20). Solo existe en desarrollo
 * (`app/dev-routes.tsx`) y sirve para probar las piezas comunes en el navegador.
 *
 * @returns Un formulario con nombre, correo y contraseña nueva.
 */
export function FormErrorsDemoPage() {
  const form = useForm<ValoresDemo>({
    resolver: zodResolver(demoSchema),
    criteriaMode: 'all',
    defaultValues: { nombre: '', correo: '', contrasena: '' },
  })
  const { isSubmitSuccessful } = useFormState({ control: form.control })
  const mutation = useFormErrorsDemoMutation()

  /**
   * Valida el formulario y, si pasa, lo envía y lleva el rechazo de la API a sus campos.
   *
   * @param event - Evento de envío del formulario.
   * @returns Una promesa que se resuelve cuando termina el envío.
   */
  const submitForm = form.handleSubmit(async (values) => {
    const result = await mutation.mutateAsync(values)
    if (!result.aceptado) applyServerErrors(result.cuerpo, CAMPOS, form.setError)
  })

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <h1 className="mb-4 text-lg font-semibold">Demostración de errores de formulario</h1>
      {/* noValidate: sin él el navegador valida el correo por su cuenta y no deja mostrar el error */}
      {/* Al cambiar un campo se retira la confirmación del envío anterior */}
      <form noValidate onSubmit={submitForm} onChange={() => mutation.reset()}>
        <FieldGroup>
          <FormField control={form.control} name="nombre" label="Nombre">
            {(controlProps) => <Input {...controlProps} autoComplete="off" />}
          </FormField>
          <FormField control={form.control} name="correo" label="Correo">
            {(controlProps) => <Input {...controlProps} type="email" autoComplete="off" />}
          </FormField>
          <FormField control={form.control} name="contrasena" label="Contraseña nueva">
            {(controlProps) => <Input {...controlProps} type="password" autoComplete="new-password" />}
          </FormField>
          <FormError control={form.control} />
          <FormSubmitButton control={form.control}>Enviar</FormSubmitButton>
          {isSubmitSuccessful && mutation.data?.aceptado && <p role="status">Formulario enviado.</p>}
        </FieldGroup>
      </form>
    </main>
  )
}
