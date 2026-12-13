import { createStrictObjectSchema, createTextSchema } from '@edwar-motos/shared'
import { zodResolver } from '@hookform/resolvers/zod'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useForm } from 'react-hook-form'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { FormField } from '@/components/comunes/form-field.tsx'
import { Input } from '@/components/ui/input'
import { applyServerErrors } from '../apply-server-errors.ts'
import { useFormFieldArray } from '../use-form-field-array.ts'

const schema = createStrictObjectSchema({
  items: z.array(createStrictObjectSchema({ nombre: createTextSchema({ max: 10 }) })),
})

/**
 * Formulario con una lista, cuyo envío la API rechaza en los elementos 2 y 3.
 *
 * @returns La lista de tres elementos con sus botones.
 */
function ListForm() {
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { items: [{ nombre: 'Uno' }, { nombre: 'Dos' }, { nombre: 'Tres' }] },
  })
  const { fields, append, prepend, insert, remove, swap, move } = useFormFieldArray(form, 'items')

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit(() =>
        applyServerErrors(
          {
            codigo: 'VALIDACION',
            mensaje: 'Los datos enviados no son válidos.',
            errores: [
              { campo: 'items.1.nombre', mensaje: 'Dos rechazado.' },
              { campo: 'items.2.nombre', mensaje: 'Tres rechazado.' },
            ],
          },
          fields.map((_, index) => `items.${index}.nombre` as const),
          form.setError,
        ),
      )}
    >
      {fields.map((field, index) => (
        <div key={field.id}>
          <FormField control={form.control} name={`items.${index}.nombre`} label={`Elemento ${index + 1}`}>
            {(controlProps) => <Input {...controlProps} />}
          </FormField>
          <button type="button" onClick={() => remove(index)}>
            Quitar {index + 1}
          </button>
        </div>
      ))}
      <button type="button" onClick={() => append({ nombre: 'Final' })}>
        Agregar
      </button>
      <button type="button" onClick={() => prepend({ nombre: 'Primero' })}>
        Anteponer
      </button>
      <button type="button" onClick={() => insert(2, { nombre: 'Medio' })}>
        Insertar
      </button>
      <button type="button" onClick={() => swap(0, 2)}>
        Intercambiar
      </button>
      <button type="button" onClick={() => move(2, 0)}>
        Mover
      </button>
      <button type="submit">Enviar</button>
    </form>
  )
}

/**
 * Espera a que React Hook Form termine de revalidar la lista, que lo hace de forma asíncrona.
 *
 * @returns Una promesa que se resuelve cuando ya no quedan tareas pendientes.
 */
function waitForRevalidation() {
  return act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)))
}

/**
 * Dibuja la lista, la envía para recibir los dos rechazos y pulsa un botón.
 *
 * @param button - Nombre del botón que cambia la lista.
 * @returns El usuario simulado.
 */
async function changeRejectedList(button: string) {
  render(<ListForm />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Enviar' }))
  await waitForRevalidation()

  await user.click(screen.getByRole('button', { name: button }))
  await waitForRevalidation()
  return user
}

/**
 * Lee qué elementos muestran error.
 *
 * @returns Una entrada «valor: mensaje» por cada campo con error, en su orden en pantalla.
 */
function listShownErrors() {
  return screen
    .getAllByRole<HTMLInputElement>('textbox')
    .filter((input) => input.getAttribute('aria-invalid') === 'true')
    .map((input) => `${input.value}: ${document.getElementById(input.getAttribute('aria-describedby')!)?.textContent}`)
}

describe('useFormFieldArray (HT-20)', () => {
  it.each([
    ['Quitar 1', ['Dos: Dos rechazado.', 'Tres: Tres rechazado.']],
    ['Quitar 2', ['Tres: Tres rechazado.']],
    ['Agregar', ['Dos: Dos rechazado.', 'Tres: Tres rechazado.']],
    ['Anteponer', ['Dos: Dos rechazado.', 'Tres: Tres rechazado.']],
    ['Insertar', ['Dos: Dos rechazado.', 'Tres: Tres rechazado.']],
    ['Intercambiar', ['Tres: Tres rechazado.', 'Dos: Dos rechazado.']],
    ['Mover', ['Tres: Tres rechazado.', 'Dos: Dos rechazado.']],
  ])('tras «%s», cada error de la API sigue en su elemento', async (button, expected) => {
    await changeRejectedList(button)

    expect(listShownErrors()).toEqual(expected)
  })

  it('un error conservado desaparece al corregir su elemento', async () => {
    const user = await changeRejectedList('Quitar 1')

    await user.type(screen.getByLabelText('Elemento 1'), 'x')
    await waitForRevalidation()

    expect(listShownErrors()).toEqual(['Tres: Tres rechazado.'])
  })
})
