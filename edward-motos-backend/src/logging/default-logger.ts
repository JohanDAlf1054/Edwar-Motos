import { env } from '../config/env.js';
import { createLogger } from './logger.js';

/** Logger de la API: escribe en la salida estándar y, en las pruebas (`NODE_ENV=test`), no escribe nada. */
export const logger = createLogger(undefined, env.NODE_ENV === 'test' ? 'silent' : 'info');
