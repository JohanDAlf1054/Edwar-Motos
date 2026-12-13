// Frontera pública del módulo de bitácora: otro módulo importa solo desde aquí (nunca el modelo, el
// repositorio ni el compositor del detalle). El módulo no tiene router: la consulta llega con HU-068.
export { recordAuditEntry } from './bitacora.service.js';
export type { OpcionesRegistroBitacora } from './bitacora.service.js';
export type { RegistroBitacora } from './bitacora.repository.js';
