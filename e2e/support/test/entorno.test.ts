import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const spawnSyncMock = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ spawnSync: spawnSyncMock }))

import {
  E2E_API_ENV,
  E2E_DATABASE_NAME,
  E2E_JWT_SECRET,
  assertE2eDatabaseName,
  createE2ePostgresDatabase,
  dropE2eDatabases,
  dropMongoDatabase,
  dropPostgresDatabase,
  needsShell,
  prepareE2eDatabases,
  runCommand,
} from '../entorno.ts'

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!

/**
 * Simula el sistema operativo en el que corre el proceso.
 *
 * @param platform - Valor de `process.platform` (`win32`, `linux`…).
 */
function setPlatform(platform: string): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

beforeEach(() => {
  spawnSyncMock.mockReset()
  spawnSyncMock.mockReturnValue({ status: 0 })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform)
})

describe('assertE2eDatabaseName', () => {
  it('acepta solo el nombre de la base temporal', () => {
    expect(() => assertE2eDatabaseName('edwar_e2e')).not.toThrow()
    expect(E2E_DATABASE_NAME).toBe('edwar_e2e')
  })

  it.each(['edwar_motos', '', ' ', 'edwar_e2e2', 'EDWAR_E2E', 'edwar_e2e ', 'postgres', 'admin', "edwar_e2e'); db.dropDatabase(); ('"])(
    'se niega a borrar cualquier otra base (%j)',
    (name) => {
      expect(() => assertE2eDatabaseName(name)).toThrow(/Se niega a borrar/)
    },
  )
})

describe('needsShell', () => {
  it('solo es verdadero para pnpm en Windows', () => {
    setPlatform('win32')
    expect(needsShell('pnpm')).toBe(true)
    expect(needsShell('docker')).toBe(false)
    expect(needsShell('')).toBe(false)
  })

  it.each(['linux', 'darwin'])('es falso en %s', (platform) => {
    setPlatform(platform)
    expect(needsShell('pnpm')).toBe(false)
  })
})

describe('runCommand', () => {
  it('ejecuta el programa con sus argumentos, sin shell, y devuelve 0', () => {
    setPlatform('linux')
    expect(runCommand('docker', ['ps', '-a'])).toBe(0)
    expect(spawnSyncMock).toHaveBeenCalledTimes(1)
    const [command, args, options] = spawnSyncMock.mock.calls[0]
    expect(command).toBe('docker')
    expect(args).toEqual(['ps', '-a'])
    expect(options.stdio).toBe('inherit')
    expect(options.shell).toBeUndefined()
  })

  it('lanza pnpm con shell y una sola cadena en Windows', () => {
    setPlatform('win32')
    runCommand('pnpm', ['--filter', 'x', 'exec', 'prisma'])
    const [command, options] = spawnSyncMock.mock.calls[0]
    expect(command).toBe('pnpm --filter x exec prisma')
    expect(options.shell).toBe(true)
  })

  it.each([
    ['--version', '&', 'echo', 'INYECTADO'],
    ['exec', 'echo', 'a b'],
    ['x | calc.exe'],
    ['> salida.txt'],
    ['%PATH%'],
    ['"comillas"'],
    ['x&calc'],
    ['a\nb'],
    [''],
  ])('con shell rechaza los argumentos que lo partirían o inyectarían (%j)', (...args) => {
    setPlatform('win32')
    expect(() => runCommand('pnpm', args)).toThrow(/Argumento no permitido/)
    expect(spawnSyncMock).not.toHaveBeenCalled()
  })

  it('con shell acepta los argumentos seguros que usa la preparación de la API', () => {
    setPlatform('win32')
    expect(() =>
      runCommand('pnpm', ['--filter', 'edward-motos-backend', 'exec', 'prisma', 'migrate', 'deploy', 'a_b.c@d:e/f=g']),
    ).not.toThrow()
  })

  it('sin shell no restringe los argumentos, porque no pasan por ningún shell', () => {
    setPlatform('linux')
    runCommand('docker', ['exec', 'x', '--eval', "db.getSiblingDB('a b').dropDatabase()"])
    expect(spawnSyncMock.mock.calls[0][1]).toContain("db.getSiblingDB('a b').dropDatabase()")
  })

  it('explica cómo resolverlo cuando docker no está instalado o no está en el PATH', () => {
    setPlatform('linux')
    spawnSyncMock.mockReturnValue({ error: Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }), status: null })
    expect(() => runCommand('docker', ['ps'])).toThrow(/No se encontró «docker».*Docker Desktop.*pnpm db:up/)
  })

  it('con otro programa ausente no menciona Docker', () => {
    setPlatform('linux')
    spawnSyncMock.mockReturnValue({ error: Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' }), status: null })
    expect(() => runCommand('node', ['-v'])).toThrow(/No se encontró «node»\. Comprueba/)
  })

  it('suma las variables indicadas a las del proceso', () => {
    setPlatform('linux')
    runCommand('docker', ['ps'], { env: { E2E_VARIABLE_PRUEBA: 'valor' } })
    const options = spawnSyncMock.mock.calls[0][2]
    expect(options.env.E2E_VARIABLE_PRUEBA).toBe('valor')
    expect(options.env.PATH ?? options.env.Path).toBeDefined()
  })

  it('lanza un error con el comando y el código si termina con error', () => {
    setPlatform('linux')
    spawnSyncMock.mockReturnValue({ status: 2 })
    expect(() => runCommand('docker', ['exec', 'x'])).toThrow('«docker exec x» terminó con el código 2.')
  })

  it('devuelve el código sin lanzar si allowFailure es verdadero', () => {
    setPlatform('linux')
    spawnSyncMock.mockReturnValue({ status: 3 })
    expect(runCommand('docker', ['ps'], { allowFailure: true })).toBe(3)
  })

  it('trata un proceso terminado por una señal (sin código) como fallo con código 1', () => {
    setPlatform('linux')
    spawnSyncMock.mockReturnValue({ status: null })
    expect(() => runCommand('docker', ['ps'])).toThrow(/código 1/)
    expect(runCommand('docker', ['ps'], { allowFailure: true })).toBe(1)
  })

  it('relanza el error si el programa no puede ejecutarse', () => {
    setPlatform('linux')
    const error = new Error('spawn docker ENOENT')
    spawnSyncMock.mockReturnValue({ error, status: null })
    expect(() => runCommand('docker', ['ps'], { allowFailure: true })).toThrow(error)
  })
})

describe('dropPostgresDatabase y dropMongoDatabase', () => {
  it('borran la base temporal con docker exec en el contenedor correcto', () => {
    setPlatform('linux')
    dropPostgresDatabase('edwar_e2e')
    dropMongoDatabase('edwar_e2e')
    const [pg, mongo] = spawnSyncMock.mock.calls
    expect(pg[0]).toBe('docker')
    expect(pg[1]).toEqual(['exec', 'edwar-motos-postgres', 'dropdb', '-U', 'edwar', '--if-exists', '--force', 'edwar_e2e'])
    expect(mongo[1]).toEqual([
      'exec', 'edwar-motos-mongo', 'mongosh', '--quiet', '--eval', "db.getSiblingDB('edwar_e2e').dropDatabase()",
    ])
  })

  it.each(['edwar_motos', '', 'edwar_e2e2'])('no ejecutan ningún comando con la base «%s»', (name) => {
    expect(() => dropPostgresDatabase(name)).toThrow(/Se niega a borrar/)
    expect(() => dropMongoDatabase(name)).toThrow(/Se niega a borrar/)
    expect(spawnSyncMock).not.toHaveBeenCalled()
  })

  it('propagan el fallo de docker', () => {
    setPlatform('linux')
    spawnSyncMock.mockReturnValue({ status: 1 })
    expect(() => dropPostgresDatabase('edwar_e2e')).toThrow(/terminó con el código 1/)
    expect(() => dropMongoDatabase('edwar_e2e')).toThrow(/terminó con el código 1/)
  })
})

describe('dropE2eDatabases', () => {
  it('borra primero PostgreSQL y después MongoDB', () => {
    setPlatform('linux')
    dropE2eDatabases()
    expect(spawnSyncMock).toHaveBeenCalledTimes(2)
    expect(spawnSyncMock.mock.calls[0][1]).toContain('dropdb')
    expect(spawnSyncMock.mock.calls[1][1]).toContain('mongosh')
  })

  it('no intenta borrar MongoDB si falla PostgreSQL', () => {
    setPlatform('linux')
    spawnSyncMock.mockReturnValue({ status: 1 })
    expect(() => dropE2eDatabases()).toThrow()
    expect(spawnSyncMock).toHaveBeenCalledTimes(1)
  })
})

describe('createE2ePostgresDatabase', () => {
  it('crea la base temporal con docker exec createdb', () => {
    setPlatform('linux')
    createE2ePostgresDatabase()
    expect(spawnSyncMock.mock.calls[0][1]).toEqual(['exec', 'edwar-motos-postgres', 'createdb', '-U', 'edwar', 'edwar_e2e'])
  })

  it('lanza un error si la base no se puede crear', () => {
    setPlatform('linux')
    spawnSyncMock.mockReturnValue({ status: 1 })
    expect(() => createE2ePostgresDatabase()).toThrow(/createdb/)
  })
})

describe('E2E_API_ENV', () => {
  it('apunta la API a las bases temporales y a su propio puerto', () => {
    expect(E2E_API_ENV.PORT).toBe('3999')
    expect(E2E_API_ENV.DATABASE_URL).toMatch(/\/edwar_e2e$/)
    expect(E2E_API_ENV.MONGODB_URI).toMatch(/\/edwar_e2e\?/)
    expect(E2E_API_ENV.NODE_ENV).toBe('development')
  })

  it('autoriza por CORS solo el origen de la web de las pruebas', () => {
    expect(E2E_API_ENV.CORS_ORIGIN).toBe('http://localhost:5199')
  })

  it('lleva una clave del JWT de pruebas que la API acepta fuera de producción', () => {
    expect(E2E_API_ENV.JWT_SECRET).toBe(E2E_JWT_SECRET)
    expect(E2E_JWT_SECRET.startsWith('prueba-')).toBe(true)
    expect(E2E_JWT_SECRET.length).toBeGreaterThanOrEqual(32)
  })

  it('no usa en las pruebas la clave de las pruebas de la API', () => {
    expect(E2E_JWT_SECRET).not.toBe('prueba-vitest-api-clave-solo-para-pruebas')
  })
})

describe('prepareE2eDatabases', () => {
  it('borra los restos, crea la base y aplica las migraciones, en ese orden', () => {
    setPlatform('linux')
    prepareE2eDatabases()
    const calls = spawnSyncMock.mock.calls.map((call) => [call[0], ...call[1]].join(' '))
    expect(calls).toHaveLength(4)
    expect(calls[0]).toContain('dropdb')
    expect(calls[1]).toContain('mongosh')
    expect(calls[2]).toContain('createdb')
    expect(calls[3]).toMatch(/^pnpm --filter edward-motos-backend exec prisma migrate deploy$/)
  })

  it('aplica las migraciones contra la base temporal y no contra la de desarrollo', () => {
    setPlatform('linux')
    prepareE2eDatabases()
    const options = spawnSyncMock.mock.calls[3][2]
    expect(options.env.DATABASE_URL).toBe(E2E_API_ENV.DATABASE_URL)
    expect(options.env.DATABASE_URL).toMatch(/edwar_e2e$/)
  })

  it.each([
    [1, 'borrar los restos de una ejecución anterior', 1],
    [3, 'crear la base de PostgreSQL', 3],
    [4, 'aplicar las migraciones (prisma migrate deploy)', 4],
  ])('si falla la llamada %i, el mensaje nombra el paso «%s» y sugiere comprobar Docker', (failingCall, step, expectedCalls) => {
    setPlatform('linux')
    let count = 0
    spawnSyncMock.mockImplementation(() => ({ status: ++count === failingCall ? 1 : 0 }))
    let thrown: Error | undefined
    try {
      prepareE2eDatabases()
    } catch (error) {
      thrown = error as Error
    }
    expect(thrown?.message).toContain(`falló el paso «${step}»`)
    expect(thrown?.message).toContain('terminó con el código 1')
    expect(thrown?.message).toContain('pnpm db:up')
    expect(thrown?.cause).toBeInstanceOf(Error)
    // No sigue con los pasos siguientes después de un fallo
    expect(spawnSyncMock).toHaveBeenCalledTimes(expectedCalls)
  })

  it('con Docker ausente explica cómo resolverlo', () => {
    setPlatform('linux')
    spawnSyncMock.mockReturnValue({ error: Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }), status: null })
    expect(() => prepareE2eDatabases()).toThrow(/No se pudo preparar la base temporal «edwar_e2e».*No se encontró «docker»/)
  })

  it('no repite la sugerencia de Docker cuando la causa ya la incluye', () => {
    setPlatform('linux')
    spawnSyncMock.mockReturnValue({ error: Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }), status: null })
    let message = ''
    try {
      prepareE2eDatabases()
    } catch (error) {
      message = (error as Error).message
    }
    expect(message.split('pnpm db:up')).toHaveLength(2)
  })

  it('no rodea con el mensaje un error que no es una instancia de Error', () => {
    setPlatform('linux')
    spawnSyncMock.mockImplementation(() => {
      throw 'texto suelto'
    })
    expect(() => prepareE2eDatabases()).toThrow(/texto suelto/)
  })
})
