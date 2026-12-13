/**
 * Mensaje fijo del 403 `SIN_PERMISO` (RNF18, HT-18). Es el mismo para todo permiso que falte: no nombra el
 * permiso ni el rol del usuario, para que la respuesta no ayude a descubrir qué exige cada ruta. La web ya
 * conoce los permisos del usuario por `GET /api/v1/me`.
 */
export const MENSAJE_SIN_PERMISO = 'No tiene permiso para realizar esta acción.';
