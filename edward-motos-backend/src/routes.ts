import { Router } from 'express';
import { requireAuth, requireCsrf } from './modules/autenticacion/index.js';
import { createUsuariosRouter } from './modules/usuarios/index.js';
import { createAuthRouter } from './modules/autenticacion/auth.routes.js';
import { createCatalogosRouter } from './modules/catalogos/catalogo.routes.js';
import { createClientesRouter } from './modules/clientes/index.js';
import { createOrdenesRouter } from './modules/ordenes-servicio/index.js';
import { createVehiculosRouter } from './modules/vehiculos/index.js';

/** Los routers de la versión 1 de la API: el que se monta en `/api/v1` y las dos zonas donde se registran las rutas. */
export interface V1Routers {
    /**
     * Router completo, montado en `/api/v1`: primero `requireCsrf`, luego las rutas públicas, después `requireAuth`
     * y al final las protegidas.
     */
    router: Router;
    /** Rutas que no piden autenticación: inicio de sesión, recuperación de contraseña y logotipo del taller. */
    publico: Router;
    /**
     * Rutas que exigen un token de acceso válido y una sesión activa. Aquí se registran las rutas de dominio, y
     * cada una declara el permiso que exige con `requirePermission` o, si es una acción sobre la propia cuenta,
     * lo dice con `allowWithoutPermission` (HT-18).
     */
    protegido: Router;
}

/**
 * Crea el router de la versión 1 de la API, montado en `/api/v1`. Toda ruta nace protegida: los módulos de
 * dominio registran sus rutas en `protegido`, y solo las del inicio de sesión, la recuperación de contraseña y
 * el logotipo público se registran en `publico`. Una ruta inexistente sin token responde 401 y no 404, así que
 * la API no revela qué rutas existen. `requireCsrf` va primero, antes de las rutas públicas y de `requireAuth`,
 * para que toda ruta que modifica datos con cookies de autenticación, también una pública como la renovación
 * del token, exija el token anti-CSRF sin que cada una lo monte (HT-11).
 *
 * `protegido` ya trae montado el router de usuarios (`GET /me`); los demás módulos de dominio montan el suyo
 * aquí cuando llegan sus historias. Una prueba de arquitectura recorre todas las rutas de `protegido` y falla
 * si alguna no declara su permiso (HT-18).
 *
 * @returns El router completo y las dos zonas donde se registran las rutas; `publico` sin rutas todavía.
 */
export function createV1Router(): V1Routers {
    const publico = Router();
    const protegido = Router();
    const router = Router();

    router.use(requireCsrf);
    publico.use(createAuthRouter());
    router.use(publico);
    router.use(requireAuth);
    protegido.use(createUsuariosRouter());
    protegido.use(createCatalogosRouter());
    protegido.use(createClientesRouter());
    protegido.use(createVehiculosRouter());
    protegido.use(createOrdenesRouter());
    router.use(protegido);

    return { router, publico, protegido };
}
