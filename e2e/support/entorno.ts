import { spawnSync } from 'node:child_process'

/** Puerto de la API que levantan las pruebas de extremo a extremo (distinto del 3000 de desarrollo). */
export const E2E_API_PORT = 3999

/** Puerto de la web que levantan las pruebas de extremo a extremo (distinto del 5173 de desarrollo). */
export const E2E_WEB_PORT = 5199

/** Nombre de las bases temporales de PostgreSQL y de MongoDB. Ninguna base de desarrollo empieza así. */
export const E2E_DATABASE_NAME = 'edwar_e2e'

/** Contenedores del Compose de `infra/`. */
export const POSTGRES_CONTAINER = 'edwar-motos-postgres'
export const MONGO_CONTAINER = 'edwar-motos-mongo'

/** Credenciales por defecto de `infra/docker-compose.yml` (solo para desarrollo y pruebas). */
const POSTGRES_USER = 'edwar'
const POSTGRES_PASSWORD = 'edwar_dev'

/** Cadena de conexión de la base temporal de PostgreSQL (el Compose la publica en el puerto 5433). */
export const E2E_DATABASE_URL = `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:5433/${E2E_DATABASE_NAME}`

/** Cadena de conexión de la base temporal de MongoDB (replica set `rs0`). */
export const E2E_MONGODB_URI = `mongodb://localhost:27017/${E2E_DATABASE_NAME}?replicaSet=rs0`

/**
 * Confirma que un nombre de base es el temporal de las pruebas de extremo a extremo antes de
 * borrarla, para que un error de configuración nunca alcance `edwar_motos` ni otra base real.
 *
 * @param name - Nombre de la base que se va a borrar.
 * @throws {Error} Si el nombre no es exactamente `edwar_e2e`.
 */
export function assertE2eDatabaseName(name: string): void {
  if (name !== E2E_DATABASE_NAME) {
    throw new Error(`Se niega a borrar la base «${name}»: solo se borra «${E2E_DATABASE_NAME}».`)
  }
}

/** Argumentos que pueden pasarse a un comando lanzado con shell sin entrecomillar. */
const SHELL_SAFE_ARGUMENT = /^[A-Za-z0-9_.@:/=-]+$/

/**
 * Indica si un programa debe lanzarse a través del shell: en Windows `pnpm` es un archivo
 * `.cmd`, que `spawn` no encuentra sin shell.
 *
 * @param command - Nombre del programa (`pnpm`, `docker`…).
 * @returns `true` solo para `pnpm` en Windows.
 */
export function needsShell(command: string): boolean {
  return process.platform === 'win32' && command === 'pnpm'
}

/**
 * Ejecuta un comando y espera a que termine, mostrando su salida.
 *
 * @param command - Programa (`docker`, `pnpm`…).
 * @param args - Argumentos, sin entrecomillar. Cuando el programa se lanza con shell (`pnpm` en
 * Windows) solo se aceptan letras, números y `_ . @ : / = -`: el shell recibe una sola cadena y
 * cualquier otro carácter (espacios, `&`, `|`, `>`, `%`, comillas) la partiría o inyectaría
 * comandos.
 * @param options.env - Variables que se suman a las del proceso actual.
 * @param options.allowFailure - Si es `true`, un código de salida distinto de 0 no lanza error.
 * @returns El código de salida del comando.
 * @throws {Error} Si un argumento no es seguro para el shell, si el programa no se encuentra
 * (mensaje que explica cómo resolverlo) o no puede ejecutarse, o si termina con error y
 * `allowFailure` no es `true`.
 */
export function runCommand(
  command: string,
  args: string[],
  options: { env?: Record<string, string>; allowFailure?: boolean } = {},
): number {
  const env = { ...process.env, ...options.env }
  // En Windows `pnpm` es un .cmd y solo se encuentra con shell; `docker` es un .exe. Con shell
  // se pasa una sola cadena (Node desaconseja combinar `shell` con un arreglo de argumentos)
  let result: ReturnType<typeof spawnSync>
  if (needsShell(command)) {
    const unsafe = args.find((arg) => !SHELL_SAFE_ARGUMENT.test(arg))
    if (unsafe !== undefined) {
      throw new Error(`Argumento no permitido para un comando con shell: «${unsafe}».`)
    }
    result = spawnSync([command, ...args].join(' '), { stdio: 'inherit', env, shell: true })
  } else {
    result = spawnSync(command, args, { stdio: 'inherit', env })
  }
  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        `No se encontró «${command}». Comprueba que esté instalado y en el PATH` +
          (command === 'docker' ? ' y que Docker Desktop esté encendido (`pnpm db:up`).' : '.'),
      )
    }
    throw result.error
  }
  const code = result.status ?? 1
  if (code !== 0 && !options.allowFailure) {
    throw new Error(`«${command} ${args.join(' ')}» terminó con el código ${code}.`)
  }
  return code
}

/**
 * Borra una base de PostgreSQL si existe, cerrando sus conexiones abiertas. Confirma el nombre
 * antes de ejecutar nada.
 *
 * @param name - Nombre de la base; solo se acepta `edwar_e2e`.
 * @throws {Error} Si el nombre no es el de la base temporal (no se ejecuta ningún comando), o si
 * `docker` no está disponible o el contenedor no responde.
 */
export function dropPostgresDatabase(name: string): void {
  assertE2eDatabaseName(name)
  runCommand('docker', [
    'exec', POSTGRES_CONTAINER, 'dropdb', '-U', POSTGRES_USER, '--if-exists', '--force', name,
  ])
}

/**
 * Borra una base de MongoDB si existe. Confirma el nombre antes de ejecutar nada.
 *
 * @param name - Nombre de la base; solo se acepta `edwar_e2e`.
 * @throws {Error} Si el nombre no es el de la base temporal (no se ejecuta ningún comando), o si
 * `docker` no está disponible o el contenedor no responde.
 */
export function dropMongoDatabase(name: string): void {
  assertE2eDatabaseName(name)
  runCommand('docker', [
    'exec', MONGO_CONTAINER, 'mongosh', '--quiet', '--eval', `db.getSiblingDB('${name}').dropDatabase()`,
  ])
}

/**
 * Borra las dos bases temporales (PostgreSQL y MongoDB) si existen.
 *
 * @throws {Error} Si `docker` no está disponible o un contenedor no responde.
 */
export function dropE2eDatabases(): void {
  dropPostgresDatabase(E2E_DATABASE_NAME)
  dropMongoDatabase(E2E_DATABASE_NAME)
}

/**
 * Crea la base temporal de PostgreSQL, vacía. La de MongoDB se crea sola al escribir en ella.
 *
 * @throws {Error} Si `docker` no está disponible o la base no se puede crear.
 */
export function createE2ePostgresDatabase(): void {
  runCommand('docker', ['exec', POSTGRES_CONTAINER, 'createdb', '-U', POSTGRES_USER, E2E_DATABASE_NAME])
}

/**
 * Clave de firma del JWT de las pruebas de extremo a extremo. Empieza por «prueba-»: la API la
 * rechaza con `NODE_ENV=production` (HT-14), así que no sirve fuera de las pruebas.
 */
export const E2E_JWT_SECRET = 'prueba-e2e-clave-solo-para-pruebas-0123'

/** Variables con las que se lanza la API de las pruebas, apuntando a las bases temporales. */
export const E2E_API_ENV: Record<string, string> = {
  NODE_ENV: 'development',
  PORT: String(E2E_API_PORT),
  JWT_SECRET: E2E_JWT_SECRET,
  DATABASE_URL: E2E_DATABASE_URL,
  MONGODB_URI: E2E_MONGODB_URI,
  // Dominio autorizado por CORS (HT-15): la web de las pruebas. Por el proxy de Vite sus llamadas son del
  // mismo origen; solo las que van directas a la API necesitan este permiso
  CORS_ORIGIN: `http://localhost:${E2E_WEB_PORT}`,
}

/**
 * Deja las bases temporales listas para la API: borra los restos de una ejecución anterior,
 * crea la base de PostgreSQL y le aplica las migraciones (la de MongoDB se crea sola al
 * escribir). Si un paso falla, el error dice cuál fue y qué comprobar, porque de otro modo
 * Playwright solo informa de que el servidor no arrancó tras 120 s.
 *
 * @throws {Error} Si falla el borrado de restos, la creación de la base o las migraciones. El
 * mensaje nombra el paso, sugiere comprobar Docker (`pnpm db:up`) y conserva la causa original.
 */
export function prepareE2eDatabases(): void {
  const steps: Array<[string, () => void]> = [
    ['borrar los restos de una ejecución anterior', dropE2eDatabases],
    ['crear la base de PostgreSQL', createE2ePostgresDatabase],
    [
      'aplicar las migraciones (prisma migrate deploy)',
      () => {
        runCommand('pnpm', ['--filter', 'edward-motos-backend', 'exec', 'prisma', 'migrate', 'deploy'], {
          env: E2E_API_ENV,
        })
      },
    ],
  ]
  for (const [description, run] of steps) {
    try {
      run()
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      // El error de «docker no encontrado» ya trae esta sugerencia: no se repite
      const hint = reason.includes('pnpm db:up')
        ? ''
        : ' Comprueba que Docker Desktop esté encendido y que PostgreSQL y MongoDB estén sanos (`pnpm db:up`).'
      throw new Error(
        `No se pudo preparar la base temporal «${E2E_DATABASE_NAME}»: falló el paso «${description}». ${reason}${hint}`,
        { cause },
      )
    }
  }
}
