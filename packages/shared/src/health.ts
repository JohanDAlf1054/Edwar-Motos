import { z } from 'zod';

/** Resultado de comprobar un servicio (PostgreSQL o MongoDB). */
export const estadoServicioSchema = z.enum(['ok', 'error']);
export type EstadoServicio = z.infer<typeof estadoServicioSchema>;

/**
 * Cuerpo de la respuesta de `GET /api/health`: el estado general y el de cada servicio. La API lo
 * envía con 200 si todo funciona y con 503 si algún servicio falla (el cuerpo es el mismo), y la web
 * lo valida con este esquema. Una clave de más se ignora, para que agregar un servicio en la API no
 * rompa una web anterior.
 */
export const healthReportSchema = z.object({
    estado: estadoServicioSchema,
    servicios: z.object({
        postgresql: estadoServicioSchema,
        mongodb: estadoServicioSchema,
    }),
});
export type HealthReport = z.infer<typeof healthReportSchema>;
