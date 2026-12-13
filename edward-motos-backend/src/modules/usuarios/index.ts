// Frontera pública del módulo de usuarios: otro módulo importa solo desde aquí. Por ahora exporta el router
// (`GET /me`); las rutas de gestión de usuarios llegan con HU-020 y siguientes.
export { createUsuariosRouter } from './usuario.routes.js';
