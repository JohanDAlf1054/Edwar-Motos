import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TestForm } from '@/test-utils/test-form.tsx'

/**
 * Dibuja el formulario con un envío que no termina hasta que la prueba lo decida.
 *
 * @returns El usuario simulado, el envío simulado y la función que le da su respuesta.
 */
function renderPendingForm() {
  let respond: (body: unknown) => void = () => {}
  const rejectSubmit = vi.fn(
    () =>
      new Promise<unknown>((resolve) => {
        respond = resolve
      }),
  )
  render(<TestForm rejectSubmit={rejectSubmit} />)
  return {
    user: userEvent.setup(),
    rejectSubmit,
    respondWith: (body: unknown) => act(async () => respond(body)),
  }
}

const RECHAZO_GENERAL = { codigo: 'CONFLICTO', mensaje: 'Ya existe.' }

describe('Formulario mientras se envía (HT-20)', () => {
  it('bloquea los campos y el botón, y los libera con la respuesta', async () => {
    const { user, respondWith } = renderPendingForm()
    const nombre = screen.getByLabelText('Nombre')
    const button = screen.getByRole('button', { name: 'Enviar' })

    await user.click(button)

    for (const label of ['Nombre', 'Apodo', 'Contraseña']) {
      expect(screen.getByLabelText(label)).toHaveAttribute('readonly')
    }
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await user.type(nombre, 'XYZ')
    expect(nombre).toHaveValue('Marta')

    await respondWith(RECHAZO_GENERAL)

    await waitFor(() => expect(nombre).not.toHaveAttribute('readonly'))
    expect(button).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('no envía dos veces, ni con otro clic ni con Enter en un campo', async () => {
    const { user, rejectSubmit } = renderPendingForm()
    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    await user.type(screen.getByLabelText('Nombre'), '{Enter}')

    expect(rejectSubmit).toHaveBeenCalledOnce()
  })

  it('conserva el foco en el botón al enviar con el teclado', async () => {
    const { user, respondWith } = renderPendingForm()
    const button = screen.getByRole('button', { name: 'Enviar' })
    button.focus()

    await user.keyboard('{Enter}')
    expect(button).toHaveFocus()
    await respondWith(RECHAZO_GENERAL)

    expect(await screen.findByRole('alert')).toHaveTextContent('Ya existe.')
    expect(button).toHaveFocus()
  })

  it('lleva el foco al primer campo que rechaza la API', async () => {
    const { user, respondWith } = renderPendingForm()
    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    await respondWith({
      codigo: 'VALIDACION',
      mensaje: 'Los datos enviados no son válidos.',
      errores: [{ campo: 'apodo', mensaje: 'Ese apodo no se admite.' }],
    })

    await waitFor(() => expect(screen.getByLabelText('Apodo')).toHaveFocus())
  })
})
