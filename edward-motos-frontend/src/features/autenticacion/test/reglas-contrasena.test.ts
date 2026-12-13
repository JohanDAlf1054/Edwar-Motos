import { contrasenaNuevaSchema, createStrictObjectSchema } from '@edwar-motos/shared'
import { zodResolver } from '@hookform/resolvers/zod'
import { describe, expect, it } from 'vitest'

const resolver = zodResolver(createStrictObjectSchema({ contrasena: contrasenaNuevaSchema }))

/**
 * Valida un formulario de contraseña nueva como lo haría React Hook Form con `criteriaMode: 'all'`.
 *
 * @param contrasena - Valor del campo.
 * @returns El resultado del resolver: los valores aceptados o los errores por campo.
 */
function resolvePasswordForm(contrasena: string) {
  return resolver({ contrasena }, undefined, {
    criteriaMode: 'all',
    fields: {},
    shouldUseNativeValidation: false,
  })
}

describe('reglas de una contraseña nueva en un formulario (RNF04, HT-04)', () => {
  it('entrega al campo todas las reglas incumplidas, en español', async () => {
    const { errors } = await resolvePasswordForm('abc')

    expect(errors.contrasena?.types?.custom).toEqual([
      'La contraseña debe tener al menos 8 caracteres.',
      'La contraseña debe incluir al menos una letra mayúscula.',
      'La contraseña debe incluir al menos un número.',
      'La contraseña debe incluir al menos un símbolo.',
    ])
  })

  it('no da errores y conserva los espacios de una contraseña válida', async () => {
    const resultado = await resolvePasswordForm(' Segura.2026 ')

    expect(resultado.errors).toEqual({})
    expect(resultado.values).toEqual({ contrasena: ' Segura.2026 ' })
  })
})
