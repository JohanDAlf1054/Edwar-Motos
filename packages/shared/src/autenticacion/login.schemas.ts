import { z } from 'zod';
import { createStrictObjectSchema } from '../comunes/estricto.js';
import { contrasenaNuevaSchema } from './contrasena.schemas.js';

/** Cuerpo de `POST /api/v1/auth/login`: el correo y la contraseña, sin reglas de robustez. */
export const inicioSesionSchema = createStrictObjectSchema({
    correo: z.string().trim().toLowerCase().min(1, 'Escribe tu correo.').max(254).email('Escribe un correo válido.'),
    contrasena: z.string().min(1, 'Escribe tu contraseña.').max(128),
});
export type InicioSesion = z.infer<typeof inicioSesionSchema>;

/** Respuesta del inicio de sesión: si el usuario debe cambiar la contraseña temporal antes de seguir. */
export interface RespuestaInicioSesion {
    requiereCambioContrasena: boolean;
}

/** Cuerpo de `POST /api/v1/me/contrasena`: la contraseña nueva que reemplaza a la temporal. */
export const cambioContrasenaSchema = createStrictObjectSchema({
    contrasenaNueva: contrasenaNuevaSchema,
});
export type CambioContrasena = z.infer<typeof cambioContrasenaSchema>;
