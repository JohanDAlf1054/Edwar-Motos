import { describe, expect, it } from 'vitest'
import { listErrorMessages } from '../error-messages.ts'

describe('listErrorMessages', () => {
  it('devuelve una lista vacía sin error o con un error sin texto', () => {
    expect(listErrorMessages(undefined)).toEqual([])
    expect(listErrorMessages({})).toEqual([])
    expect(listErrorMessages({ message: '', types: {} })).toEqual([])
  })

  it('usa el mensaje cuando no hay types', () => {
    expect(listErrorMessages({ message: 'Falta el nombre.' })).toEqual(['Falta el nombre.'])
  })

  it('reúne los textos y arreglos de types, en orden, en lugar del mensaje', () => {
    expect(listErrorMessages({ message: 'uno', types: { too_small: 'uno', custom: ['dos', 'tres'] } })).toEqual([
      'uno',
      'dos',
      'tres',
    ])
  })

  it('descarta los repetidos y los valores que no son un texto', () => {
    expect(listErrorMessages({ types: { a: 'igual', b: ['igual', 'otro'], c: true, d: undefined } })).toEqual([
      'igual',
      'otro',
    ])
  })

  it('vuelve al mensaje si types no trae ningún texto', () => {
    expect(listErrorMessages({ message: 'Obligatorio.', types: { required: true } })).toEqual(['Obligatorio.'])
  })
})
