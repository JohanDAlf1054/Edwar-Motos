import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { E2E_API_ENV, prepareE2eDatabases } from '../support/entorno.ts'

/** Carpeta de la API, desde donde se resuelven `tsx` y el cliente de Prisma. */
const BACKEND_DIR = fileURLToPath(new URL('../../edward-motos-backend/', import.meta.url))

/**
 * Prepara las bases temporales y deja la API corriendo en primer plano. Playwright lo usa como
 * comando de su `webServer`: la preparación va aquí y no en un `globalSetup` porque Playwright
 * arranca los servidores antes y espera a que `/api/health` responda bien, lo que exige que la
 * base de PostgreSQL ya exista con sus tablas.
 *
 * Pasos: prepara las bases (`prepareE2eDatabases`) y lanza la API en el puerto 3999 con las dos
 * bases temporales. La API se lanza directamente con Node (sin `pnpm` ni shell de por medio)
 * para que detener este proceso la detenga también y no quede huérfana en Windows.
 *
 * Si la preparación falla, escribe en el error estándar un mensaje que dice qué paso falló y
 * qué comprobar, y el proceso sale con código 1 sin lanzar la API.
 */
function startApi(): void {
  try {
    prepareE2eDatabases()
  } catch (error) {
    console.error(`\n[e2e] ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }

  const api = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: BACKEND_DIR,
    stdio: 'inherit',
    env: { ...process.env, ...E2E_API_ENV },
  })
  api.on('error', (error) => {
    console.error(`No se pudo lanzar la API: ${error.message}`)
    process.exit(1)
  })
  api.on('exit', (code) => process.exit(code ?? 1))
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => api.kill(signal))
  }
}

startApi()
