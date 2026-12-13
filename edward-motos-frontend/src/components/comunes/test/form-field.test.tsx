import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TestForm } from '../../../test-utils/test-form.tsx'

describe('FormField (RNF20, HT-20)', () => {
  it('resalta cada campo inválido, muestra debajo su mensaje y enfoca el primero, sin enviar', async () => {
    const user = userEvent.setup()
    const rejectSubmit = vi.fn(() => null)
    render(<TestForm valores={{ nombre: '', apodo: '' }} rejectSubmit={rejectSubmit} />)

    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    for (const label of ['Nombre', 'Apodo']) {
      const input = screen.getByLabelText(label)
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(input).toHaveAccessibleDescription(/^Demasiado pequeño/)
      expect(input.closest('[data-slot=field]')).toHaveAttribute('data-invalid', 'true')
      // El mensaje va después del control dentro del mismo campo
      expect(input.nextElementSibling).toHaveAttribute('role', 'alert')
    }
    expect(screen.getByLabelText('Nombre')).toHaveFocus()
    expect(rejectSubmit).not.toHaveBeenCalled()
  })

  it('no resalta ni describe un campo válido', async () => {
    const user = userEvent.setup()
    render(<TestForm valores={{ nombre: '' }} />)

    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    const input = screen.getByLabelText('Apodo')
    expect(input).toHaveAttribute('aria-invalid', 'false')
    expect(input).not.toHaveAttribute('aria-describedby')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('muestra a la vez todas las reglas incumplidas de la contraseña', async () => {
    const user = userEvent.setup()
    render(<TestForm valores={{ contrasena: 'abc' }} />)

    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'La contraseña debe tener al menos 8 caracteres.',
      'La contraseña debe incluir al menos una letra mayúscula.',
      'La contraseña debe incluir al menos un número.',
      'La contraseña debe incluir al menos un símbolo.',
    ])
  })

  it('no muestra errores antes del primer envío', async () => {
    const user = userEvent.setup()
    render(<TestForm valores={{ nombre: '' }} />)

    await user.type(screen.getByLabelText('Nombre'), 'a')
    await user.tab()

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
