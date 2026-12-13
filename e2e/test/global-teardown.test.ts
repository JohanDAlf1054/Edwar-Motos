import { beforeEach, describe, expect, it, vi } from 'vitest'

const dropE2eDatabasesMock = vi.hoisted(() => vi.fn())
vi.mock('../support/entorno.ts', () => ({ dropE2eDatabases: dropE2eDatabasesMock }))

import dropTemporaryDatabases from '../global-teardown.ts'

describe('dropTemporaryDatabases (global-teardown)', () => {
  beforeEach(() => {
    // Con llaves: devolver el mock haría que Vitest lo ejecute como función de limpieza
    dropE2eDatabasesMock.mockReset()
  })

  it('borra las bases temporales al terminar la ejecución', () => {
    dropTemporaryDatabases()
    expect(dropE2eDatabasesMock).toHaveBeenCalledTimes(1)
  })

  it('propaga el error si no se pueden borrar', () => {
    dropE2eDatabasesMock.mockImplementation(() => {
      throw new Error('docker no disponible')
    })
    expect(() => dropTemporaryDatabases()).toThrow('docker no disponible')
  })
})
