/**
 * Nombre de la cookie httpOnly que lleva el token de acceso (JWT de 15 minutos). La API la lee en
 * cada petición a una ruta protegida (HT-01) y la emite al iniciar sesión (HT-11, HU-013); la web
 * nunca la lee, porque el navegador no la expone a JavaScript.
 */
export const COOKIE_TOKEN_ACCESO = 'token_acceso';

/**
 * Mensaje fijo del 401 `NO_AUTENTICADO`. Es el mismo para un token ausente, alterado, vencido o de
 * una sesión cerrada: la respuesta no dice cuál fue la causa.
 */
export const MENSAJE_NO_AUTENTICADO = 'Se requiere autenticación.';

/**
 * Nombre de la cookie httpOnly que lleva el token de renovación. Viaja solo a las rutas de autenticación
 * (`/api/v1/auth`) y dura lo que reste de la sesión (HT-11, HT-06). La web nunca la lee.
 */
export const COOKIE_TOKEN_RENOVACION = 'token_renovacion';

/**
 * Nombre de la cookie que lleva el token anti-CSRF. Es la única cookie de sesión que la web puede leer: la
 * web copia su valor al encabezado `ENCABEZADO_CSRF` en cada petición que modifica datos (HT-11).
 */
export const COOKIE_TOKEN_CSRF = 'token_csrf';

/**
 * Nombre del encabezado HTTP con el que la web devuelve el token anti-CSRF. Va en minúsculas, que es como
 * Node entrega los encabezados; `fetch` no distingue mayúsculas (HT-11).
 */
export const ENCABEZADO_CSRF = 'x-csrf-token';

/**
 * Mensaje fijo del 403 `CSRF_INVALIDO`. Es el mismo sea cual sea la comprobación que falló (encabezado
 * ausente, cookie ausente, valores distintos, firma inválida o sesión distinta): no revela la causa.
 */
export const MENSAJE_CSRF_INVALIDO = 'No se pudo verificar el origen de la petición.';
