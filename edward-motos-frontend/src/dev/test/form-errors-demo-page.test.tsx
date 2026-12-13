import { onlineManager, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQueryClient } from '@/app/query-client.ts'
import { MENSAJE_ENVIO_FALLIDO } from '@/lib/apply-server-errors.ts'
import { FormErrorsDemoPage } from '../form-errors-demo-page.tsx'

// El estado de la conexión de TanStack Query es global: se restaura para las demás pruebas
afterEach(() => {
  onlineManager.setOnline(true)
})

/**
 * Dibuja la pantalla y sustituye `fetch`.
 *
 * @param fetchMock - Sustituto de `fetch`.
 * @returns El usuario simulado.
 */
function renderPage(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetchMock)
  render(
    <QueryClientProvider client={createQueryClient()}>
      <FormErrorsDemoPage />
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

/**
 * Llena el formulario con valores que pasan la validación de la web y lo envía.
 *
 * @param user - Usuario simulado.
 * @returns Una promesa que se resuelve al terminar el clic.
 */
async function submitValidForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Nombre'), 'Marta')
  await user.type(screen.getByLabelText('Correo'), 'marta@ejemplo.com')
  await user.type(screen.getByLabelText('Contraseña nueva'), 'Segura.2026')
  await user.click(screen.getByRole('button', { name: 'Enviar' }))
}

describe('FormErrorsDemoPage (RNF20, HT-20)', () => {
  it('muestra los errores en cada campo sin llamar a la API', async () => {
    const fetchMock = vi.fn()
    const user = renderPage(fetchMock)

    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    for (const label of ['Nombre', 'Correo', 'Contraseña nueva']) {
      expect(screen.getByLabelText(label)).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByLabelText(label)).toHaveAccessibleDescription()
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('pone los errores de la API en su campo', async () => {
    const body = {
      codigo: 'VALIDACION',
      mensaje: 'Los datos enviados no son válidos.',
      errores: [{ campo: 'correo', mensaje: 'Ese correo no se admite.' }],
    }
    const user = renderPage(vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 400 })))

    await submitValidForm(user)

    await waitFor(() =>
      expect(screen.getByLabelText('Correo')).toHaveAccessibleDescription('Ese correo no se admite.'),
    )
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('muestra el error general si no hay respuesta', async () => {
    const user = renderPage(vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    await submitValidForm(user)

    expect(await screen.findByRole('alert')).toHaveTextContent(MENSAJE_ENVIO_FALLIDO)
  })

  it('sin conexión intenta el envío y muestra el error general, sin dejarlo en espera', async () => {
    onlineManager.setOnline(false)
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    const user = renderPage(fetchMock)

    await submitValidForm(user)

    expect(await screen.findByRole('alert')).toHaveTextContent(MENSAJE_ENVIO_FALLIDO)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled()
  })

  it('confirma un envío aceptado', async () => {
    const user = renderPage(vi.fn().mockResolvedValue(new Response(null, { status: 204 })))

    await submitValidForm(user)

    expect(await screen.findByRole('status')).toHaveTextContent('Formulario enviado.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('retira la confirmación en cuanto se cambia el formulario', async () => {
    const user = renderPage(vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    await submitValidForm(user)
    await screen.findByRole('status')

    await user.clear(screen.getByLabelText('Nombre'))

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Nombre')).toHaveAttribute('aria-invalid', 'true')
  })
})
