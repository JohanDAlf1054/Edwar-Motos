import { respuestaErrorSchema, type ErrorCampo, type RespuestaError } from '@edwar-motos/shared'
import { describe, expect, it, vi } from 'vitest'
import { applyServerErrors, MENSAJE_ENVIO_FALLIDO } from '../apply-server-errors.ts'

type Valores = { nombre: string; apodo: string; vehiculo: { placa: string } }
const CAMPOS = ['nombre', 'apodo', 'vehiculo.placa'] as const

/**
 * Arma un 400 `VALIDACION` como el de la API y comprueba que cumple su esquema, para que las pruebas
 * no se basen en un formato inventado.
 *
 * @param errores - Errores por campo.
 * @returns El cuerpo de la respuesta.
 * @throws {z.ZodError} Si el cuerpo no cumple `respuestaErrorSchema`.
 */
function createValidationBody(errores: ErrorCampo[]): RespuestaError {
  return respuestaErrorSchema.parse({ codigo: 'VALIDACION', mensaje: 'Los datos enviados no son válidos.', errores })
}

/**
 * Aplica un cuerpo sobre un `setError` simulado.
 *
 * @param body - Cuerpo de la respuesta.
 * @returns Las llamadas a `setError`, como `[destino, mensajes, recibeFoco]`.
 */
function applyBody(body: unknown): [string, string[], boolean][] {
  const setError = vi.fn()
  applyServerErrors<Valores>(body, CAMPOS, setError)

  return setError.mock.calls.map(([name, error, options]) => [
    name,
    Object.values(error.types),
    options?.shouldFocus ?? false,
  ])
}

describe('applyServerErrors (RNF20, HT-20)', () => {
  it('pone cada error en su campo y enfoca el primero según el orden del formulario', () => {
    const body = createValidationBody([
      { campo: 'apodo', mensaje: 'Apodo no válido.' },
      { campo: 'nombre', mensaje: 'Nombre no válido.' },
    ])

    expect(applyBody(body)).toEqual([
      ['nombre', ['Nombre no válido.'], true],
      ['apodo', ['Apodo no válido.'], false],
    ])
  })

  it('junta los errores de un mismo campo y admite nombres con puntos', () => {
    const body = createValidationBody([
      { campo: 'vehiculo.placa', mensaje: 'Uno.' },
      { campo: 'vehiculo.placa', mensaje: 'Dos.' },
    ])

    expect(applyBody(body)).toEqual([['vehiculo.placa', ['Uno.', 'Dos.'], true]])
  })

  it('manda al error general lo que no es un campo del formulario', () => {
    const body = createValidationBody([
      { campo: 'cuerpo', mensaje: 'El cuerpo no es válido.' },
      { campo: 'total', mensaje: 'Campo no permitido.' },
      { campo: 'constructor', mensaje: 'Campo no permitido.' },
    ])

    expect(applyBody(body)).toEqual([
      ['root.server', ['El cuerpo no es válido.', 'Campo no permitido.', 'Campo no permitido.'], false],
    ])
  })

  it('separa los errores con campo de los que no lo tienen', () => {
    const body = createValidationBody([
      { campo: 'nombre', mensaje: 'Nombre no válido.' },
      { campo: 'vehiculo', mensaje: 'Falta el vehículo.' },
    ])

    expect(applyBody(body)).toEqual([
      ['nombre', ['Nombre no válido.'], true],
      ['root.server', ['Falta el vehículo.'], false],
    ])
  })

  it.each(['NO_AUTENTICADO', 'SIN_PERMISO', 'CONFLICTO', 'ERROR_INTERNO'] as const)(
    'muestra como error general el mensaje de %s',
    (codigo) => {
      const body = respuestaErrorSchema.parse({ codigo, mensaje: 'Mensaje de la API.' })

      expect(applyBody(body)).toEqual([['root.server', ['Mensaje de la API.'], false]])
    },
  )

  it.each([
    ['sin respuesta', undefined],
    ['un cuerpo nulo', null],
    ['un texto', '<html></html>'],
    ['un objeto ajeno', { error: 'x' }],
    ['VALIDACION sin errores', { codigo: 'VALIDACION', mensaje: 'x', errores: [] }],
  ])('usa el mensaje de envío fallido con %s', (_caso, body) => {
    expect(applyBody(body)).toEqual([['root.server', [MENSAJE_ENVIO_FALLIDO], false]])
  })
})
