import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TestForm } from '../../../test-utils/test-form.tsx'

/**
 * Arma el 400 `VALIDACION` de la API sobre los campos indicados.
 *
 * @param campos - Pares de campo y mensaje.
 * @returns El cuerpo de la respuesta.
 */
function createRejection(...campos: [string, string][]) {
  return {
    codigo: 'VALIDACION',
    mensaje: 'Los datos enviados no son válidos.',
    errores: campos.map(([campo, mensaje]) => ({ campo, mensaje })),
  }
}

describe('FormError y errores de la API (RNF20, HT-20)', () => {
  it('muestra cada error de la API en su campo, conserva lo escrito y enfoca el primero', async () => {
    const user = userEvent.setup()
    const rejection = createRejection(['nombre', 'Nombre rechazado.'], ['apodo', 'Apodo rechazado.'])
    render(<TestForm rejectSubmit={() => rejection} />)

    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    expect(screen.getByLabelText('Nombre')).toHaveAccessibleDescription('Nombre rechazado.')
    expect(screen.getByLabelText('Apodo')).toHaveAccessibleDescription('Apodo rechazado.')
    expect(screen.getByLabelText('Nombre')).toHaveValue('Marta')
    expect(screen.getByLabelText('Nombre')).toHaveFocus()
  })

  it('muestra como error general lo que no tiene campo, sin resaltar ninguno', async () => {
    const user = userEvent.setup()
    const rejection = createRejection(['cuerpo', 'El cuerpo no es válido.'])
    render(<TestForm rejectSubmit={() => rejection} />)

    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    expect(screen.getByRole('alert')).toHaveTextContent('El cuerpo no es válido.')
    expect(screen.getByLabelText('Nombre')).toHaveAttribute('aria-invalid', 'false')
  })
})

describe('corrección de un campo (RNF20, HT-20)', () => {
  it('quita el error de la web del campo corregido y conserva el de los demás', async () => {
    const user = userEvent.setup()
    render(<TestForm valores={{ nombre: '', apodo: '' }} />)
    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    await user.type(screen.getByLabelText('Nombre'), 'Marta')

    expect(screen.getByLabelText('Nombre')).toHaveAttribute('aria-invalid', 'false')
    expect(screen.getByLabelText('Nombre')).not.toHaveAttribute('aria-describedby')
    expect(screen.getByLabelText('Apodo')).toHaveAttribute('aria-invalid', 'true')
  })

  it('quita el error de la API al cambiar el campo por un valor válido y conserva el otro', async () => {
    const user = userEvent.setup()
    const rejection = createRejection(['nombre', 'Nombre rechazado.'], ['apodo', 'Apodo rechazado.'])
    render(<TestForm rejectSubmit={() => rejection} />)
    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    await user.type(screen.getByLabelText('Nombre'), 's')

    expect(screen.getByLabelText('Nombre')).toHaveAttribute('aria-invalid', 'false')
    expect(screen.queryByText('Nombre rechazado.')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Apodo')).toHaveAccessibleDescription('Apodo rechazado.')
  })

  it('si el nuevo valor sigue siendo inválido, muestra la regla que incumple ahora', async () => {
    const user = userEvent.setup()
    const rejection = createRejection(['nombre', 'Nombre rechazado.'])
    render(<TestForm rejectSubmit={() => rejection} />)
    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    await user.clear(screen.getByLabelText('Nombre'))
    await user.type(screen.getByLabelText('Nombre'), 'ab')

    expect(screen.getByLabelText('Nombre')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Nombre')).toHaveAccessibleDescription(/^Demasiado pequeño/)
    expect(screen.queryByText('Nombre rechazado.')).not.toBeInTheDocument()
  })

  it('borra el error general anterior en un nuevo envío', async () => {
    const user = userEvent.setup()
    const rejectSubmit = vi
      .fn<() => unknown>()
      .mockReturnValueOnce({ codigo: 'CONFLICTO', mensaje: 'Ya existe.' })
      .mockReturnValue(null)
    render(<TestForm rejectSubmit={rejectSubmit} />)
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Ya existe.')

    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    expect(screen.queryByText('Ya existe.')).not.toBeInTheDocument()
    expect(rejectSubmit).toHaveBeenCalledTimes(2)
  })

  it('borra el error general en un nuevo envío que la web rechaza', async () => {
    const user = userEvent.setup()
    const rejectSubmit = () => ({ codigo: 'CONFLICTO', mensaje: 'Ya existe.' })
    render(<TestForm rejectSubmit={rejectSubmit} />)
    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    await user.clear(screen.getByLabelText('Nombre'))
    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    expect(screen.queryByText('Ya existe.')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Nombre')).toHaveAttribute('aria-invalid', 'true')
  })
})
