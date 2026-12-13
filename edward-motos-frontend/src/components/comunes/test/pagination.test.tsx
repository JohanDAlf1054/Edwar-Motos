import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Pagination, type PaginationProps } from '../pagination.tsx'

/**
 * Dibuja la paginación con valores por defecto de un listado de 45 registros.
 *
 * @param cambios - Propiedades que se sustituyen.
 * @returns Las funciones espía de los dos cambios.
 */
function renderPagination(cambios: Partial<PaginationProps> = {}) {
  const onPageChange = vi.fn()
  const onPageSizeChange = vi.fn()
  render(
    <Pagination
      pagina={1}
      tamano={10}
      total={45}
      onPageChange={onPageChange}
      onPageSizeChange={onPageSizeChange}
      {...cambios}
    />,
  )
  return { onPageChange, onPageSizeChange }
}

/**
 * Busca el botón que retrocede.
 *
 * @returns El botón «Anterior».
 * @throws Si no está.
 */
function getPreviousButton() {
  return screen.getByRole('button', { name: 'Anterior' })
}

/**
 * Busca el botón que avanza.
 *
 * @returns El botón «Siguiente».
 * @throws Si no está.
 */
function getNextButton() {
  return screen.getByRole('button', { name: 'Siguiente' })
}

/**
 * Comprueba que un botón esté deshabilitado pero siga pudiendo recibir el foco.
 *
 * @param boton - Botón de la paginación.
 * @throws Si está habilitado o si no puede recibir el foco.
 */
function expectDisabled(boton: HTMLElement) {
  expect(boton).toHaveAttribute('aria-disabled', 'true')
  expect(boton).not.toHaveAttribute('disabled')
}

/**
 * Comprueba que un botón esté habilitado.
 *
 * @param boton - Botón de la paginación.
 * @throws Si está deshabilitado.
 */
function expectEnabled(boton: HTMLElement) {
  expect(boton).not.toHaveAttribute('aria-disabled', 'true')
  expect(boton).toBeEnabled()
}

describe('Pagination', () => {
  it('con 45 registros de a 10 indica «Página 1 de 5» y el total', () => {
    renderPagination()

    expect(screen.getByText('Página 1 de 5')).toBeInTheDocument()
    expect(screen.getByText('45 registros')).toBeInTheDocument()
  })

  it('con 30 por página indica «Página 1 de 2»', () => {
    renderPagination({ tamano: 30 })

    expect(screen.getByText('Página 1 de 2')).toBeInTheDocument()
    expect(screen.getByLabelText('Registros por página')).toHaveValue('30')
  })

  it('sin registros indica «Página 1 de 1» y deshabilita los dos botones', () => {
    renderPagination({ total: 0 })

    expect(screen.getByText('Página 1 de 1')).toBeInTheDocument()
    expectDisabled(getPreviousButton())
    expectDisabled(getNextButton())
  })

  it('usa el singular con un solo registro', () => {
    renderPagination({ total: 1 })

    expect(screen.getByText('1 registro')).toBeInTheDocument()
  })

  it('en la primera página solo deshabilita Anterior', () => {
    renderPagination()

    expectDisabled(getPreviousButton())
    expectEnabled(getNextButton())
  })

  it('en la última página solo deshabilita Siguiente', () => {
    renderPagination({ pagina: 5 })

    expectEnabled(getPreviousButton())
    expectDisabled(getNextButton())
  })

  it('Anterior y Siguiente piden la página vecina', async () => {
    const { onPageChange } = renderPagination({ pagina: 3 })

    await userEvent.click(getPreviousButton())
    await userEvent.click(getNextButton())

    expect(onPageChange.mock.calls).toEqual([[2], [4]])
  })

  it('ofrece 10, 15, 20 y 30 y entrega el tamaño elegido como número', async () => {
    const { onPageSizeChange } = renderPagination()
    const selector = screen.getByRole('combobox', { name: 'Registros por página' })

    expect(screen.getAllByRole('option').map((opcion) => opcion.textContent)).toEqual(['10', '15', '20', '30'])
    await userEvent.selectOptions(selector, '30')

    expect(onPageSizeChange).toHaveBeenCalledWith(30)
  })

  it('un botón deshabilitado conserva el foco y no cambia de página', async () => {
    const { onPageChange } = renderPagination({ pagina: 5 })

    getNextButton().focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(getNextButton())

    expect(getNextButton()).toHaveFocus()
    expect(onPageChange).not.toHaveBeenCalled()
  })

  it('solo avisa «Cargando…» mientras llega la página pedida', () => {
    renderPagination()
    expect(screen.queryByText('Cargando…')).not.toBeInTheDocument()
  })

  it('avisa «Cargando…» junto a la indicación de páginas', () => {
    renderPagination({ cargando: true })

    expect(screen.getByText('Cargando…')).toBeInTheDocument()
    expect(screen.getByText('Página 1 de 5')).toBeInTheDocument()
  })
})
