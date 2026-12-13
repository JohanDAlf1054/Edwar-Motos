import { contrasenaNuevaSchema, createStrictObjectSchema, createTextSchema } from '@edwar-motos/shared'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { FormError } from '@/components/comunes/form-error.tsx'
import { FormField } from '@/components/comunes/form-field.tsx'
import { FormSubmitButton } from '@/components/comunes/form-submit-button.tsx'
import { Input } from '@/components/ui/input'
import { applyServerErrors } from '@/lib/apply-server-errors.ts'

const schema = createStrictObjectSchema({
  nombre: createTextSchema({ min: 3, max: 10 }),
  apodo: createTextSchema({ max: 10 }),
  contrasena: contrasenaNuevaSchema,
})

/** Valores del formulario de las pruebas. */
type ValoresDePrueba = { nombre: string; apodo: string; contrasena: string }

/**
 * Formulario mínimo con las piezas comunes, tal como lo armaría una pantalla real. No es una prueba:
 * lo usan las de `FormField` y `FormError`.
 *
 * @param props - Propiedades del formulario.
 * @param props.valores - Valores iniciales que reemplazan a los válidos («Marta», «Tita» y
 * «Segura.2026»).
 * @param props.rejectSubmit - Simula el envío: devuelve el cuerpo del rechazo de la API, o `null` si
 * lo acepta; puede devolver una promesa, para probar el formulario mientras se envía.
 * @returns El formulario, con los campos «Nombre», «Apodo» y «Contraseña» y el botón «Enviar».
 */
export function TestForm({
  valores = {},
  rejectSubmit = () => null,
}: {
  valores?: Partial<ValoresDePrueba>
  rejectSubmit?: () => unknown
}) {
  const form = useForm<ValoresDePrueba>({
    resolver: zodResolver(schema),
    criteriaMode: 'all',
    defaultValues: { nombre: 'Marta', apodo: 'Tita', contrasena: 'Segura.2026', ...valores },
  })

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit(async () => {
        const body = await rejectSubmit()
        if (body !== null) applyServerErrors(body, ['nombre', 'apodo', 'contrasena'], form.setError)
      })}
    >
      <FormField control={form.control} name="nombre" label="Nombre">
        {(controlProps) => <Input {...controlProps} />}
      </FormField>
      <FormField control={form.control} name="apodo" label="Apodo">
        {(controlProps) => <Input {...controlProps} />}
      </FormField>
      <FormField control={form.control} name="contrasena" label="Contraseña">
        {(controlProps) => <Input {...controlProps} type="password" />}
      </FormField>
      <FormError control={form.control} />
      <FormSubmitButton control={form.control}>Enviar</FormSubmitButton>
    </form>
  )
}
