import { dropE2eDatabases } from './support/entorno.ts'

/**
 * Borra las bases temporales (`edwar_e2e` en PostgreSQL y en MongoDB) al terminar la ejecución.
 * Playwright detiene los servidores después de este paso; `dropdb --force` cierra las conexiones
 * que la API aún tenga abiertas. Nunca toca las bases de desarrollo.
 *
 * @throws {Error} Si `docker` no está disponible o un contenedor no responde.
 */
export default function dropTemporaryDatabases(): void {
  dropE2eDatabases()
}
