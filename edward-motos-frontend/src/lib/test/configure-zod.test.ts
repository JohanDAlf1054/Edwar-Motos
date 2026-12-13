import { createTextSchema } from '@edwar-motos/shared'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { en } from 'zod/locales'

describe('configure-zod (RNF20, HT-20)', () => {
  it('pone en español los mensajes de un esquema del paquete compartido sin texto propio', async () => {
    // Se parte del inglés para que la prueba dependa del módulo y no de la preparación de las pruebas
    z.config(en())
    vi.resetModules()

    await import('../configure-zod.ts')
    const result = createTextSchema({ max: 5 }).safeParse('')

    expect(result.error?.issues[0].message).toMatch(/^Demasiado pequeño/)
  })
})
