import { Router } from 'express';
import { allowWithoutPermission } from '../roles/index.js';
import { getOwnProfile } from './usuario.controller.js';

/**
 * Crea el router del módulo de usuarios. Hoy solo tiene la consulta del propio perfil: `GET /me`, que no
 * exige un permiso porque es una acción sobre la propia cuenta (ERS 3.3, `CUENTA_PROPIA`). Se monta en la
 * zona protegida de `/api/v1`, detrás de `requireAuth`.
 *
 * @returns El router, con sus rutas registradas.
 */
export function createUsuariosRouter(): Router {
    const router = Router();

    router.get('/me', allowWithoutPermission('CUENTA_PROPIA'), getOwnProfile);

    return router;
}
