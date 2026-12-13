import { randomBytes, randomInt } from 'node:crypto';
import type { ClavePermiso } from '@edwar-motos/shared';

type PrismaDePrueba = typeof import('../db/prisma.js').prisma;
type ModuloPrueba = import('../generated/prisma/enums.js').ModuloPermiso;
type AccionPrueba = import('../generated/prisma/enums.js').AccionPermiso;

// Hash argon2id válido y fijo, para usuarios de relleno sin pagar los 64 MiB de un hash nuevo (RNF03)
export const HASH_DE_RELLENO =
    '$argon2id$v=19$m=65536,t=3,p=4$L5lRuoJ5jbMx7Npqpdrbqg$mGyYfIEnYohQ1qMHxM1ExIzXrtSs0psynb1KwrjaoxQ';

const DOCE_HORAS_MS = 12 * 60 * 60 * 1000;

/**
 * Crea un rol de prueba con los permisos indicados en la base temporal a la que apunta Prisma. Las migraciones
 * no siembran la tabla `permiso` (solo la semilla), así que inserta las filas de permiso que falten.
 *
 * @param prisma - Instancia de Prisma de la prueba, ya conectada a una base temporal.
 * @param opciones - `nombre` del rol (por defecto, uno único al azar) y `permisos`, las claves `MODULO:ACCION`
 *   que tendrá (por defecto, ninguno).
 * @returns El id del rol creado, como número.
 * @throws Si PostgreSQL rechaza una inserción.
 */
export async function createTestRole(
    prisma: PrismaDePrueba,
    opciones: { nombre?: string; permisos?: readonly ClavePermiso[] } = {},
): Promise<number> {
    const rol = await prisma.rol.create({
        data: { nombre: opciones.nombre ?? `Rol de prueba ${randomBytes(6).toString('hex')}` },
    });
    for (const clave of new Set(opciones.permisos ?? [])) {
        const [modulo, accion] = clave.split(':') as [ModuloPrueba, AccionPrueba];
        const permiso = await prisma.permiso.upsert({
            where: { modulo_accion: { modulo, accion } },
            create: { modulo, accion },
            update: {},
        });
        await prisma.rolPermiso.create({ data: { rolId: rol.id, permisoId: permiso.id } });
    }
    return Number(rol.id);
}

/**
 * Crea un usuario de prueba en la base temporal a la que apunta Prisma. Por defecto tiene un rol de relleno
 * sin permisos. Cédula y correo se generan al azar para no chocar con las llaves únicas.
 *
 * @param prisma - Instancia de Prisma de la prueba, ya conectada a una base temporal.
 * @param opciones - `estado` del usuario (por defecto, `ACTIVO`) y `rolId`, el rol que tendrá (por defecto, el
 *   rol de relleno sin permisos).
 * @returns El id del usuario creado, como número.
 * @throws Si PostgreSQL rechaza la inserción.
 */
export async function createTestUser(
    prisma: PrismaDePrueba,
    opciones: { estado?: 'ACTIVO' | 'INACTIVO'; rolId?: number } = {},
): Promise<number> {
    const nombreRol = 'Rol de prueba de sesiones';
    const rolId =
        opciones.rolId !== undefined
            ? BigInt(opciones.rolId)
            : (
                  (await prisma.rol.findFirst({ where: { nombre: nombreRol } })) ??
                  (await prisma.rol.create({ data: { nombre: nombreRol } }))
              ).id;
    const sufijo = randomBytes(6).toString('hex');
    const usuario = await prisma.usuario.create({
        data: {
            nombre: 'Usuario de prueba',
            identificacion: String(randomInt(1_000_000_000, 9_999_999_999)),
            correo: `prueba-${sufijo}@ejemplo.com`,
            contrasenaHash: HASH_DE_RELLENO,
            rolId,
            estado: opciones.estado ?? 'ACTIVO',
        },
    });
    return Number(usuario.id);
}

/**
 * Crea una sesión de prueba de un usuario. Por defecto está activa y empezó ahora, con el vencimiento de
 * 12 horas de la regla de negocio.
 *
 * @param prisma - Instancia de Prisma de la prueba, ya conectada a una base temporal.
 * @param usuarioId - Usuario dueño de la sesión.
 * @param opciones - `activa`, `fechaInicio` y `venceEn` (por defecto, 12 horas después del inicio). Una sesión
 *   inactiva se crea cerrada, con el motivo `CIERRE_MANUAL`, como exige la base.
 * @returns El id de la sesión creada, como número.
 * @throws Si PostgreSQL rechaza la inserción (por ejemplo, un vencimiento de más de 12 horas).
 */
export async function createTestSession(
    prisma: PrismaDePrueba,
    usuarioId: number,
    opciones: { activa?: boolean; fechaInicio?: Date; venceEn?: Date } = {},
): Promise<number> {
    const fechaInicio = opciones.fechaInicio ?? new Date();
    const activa = opciones.activa ?? true;
    const sesion = await prisma.sesion.create({
        data: {
            usuarioId: BigInt(usuarioId),
            tokenRenovacionHash: randomBytes(32).toString('hex'),
            activa,
            fechaInicio,
            venceEn: opciones.venceEn ?? new Date(fechaInicio.getTime() + DOCE_HORAS_MS),
            ...(activa ? {} : { fechaCierre: new Date(), motivoCierre: 'CIERRE_MANUAL' as const }),
        },
    });
    return Number(sesion.id);
}

/**
 * Crea el token anti-CSRF válido de una sesión de prueba (HT-11), para las peticiones que modifican datos con
 * las cookies de la sesión: se envía en la cookie `token_csrf` y en el encabezado `x-csrf-token`. Importa el
 * módulo de autenticación al llamarla porque su `env.ts` valida las variables al evaluarse.
 *
 * @param sesionId - Id de la sesión de prueba a la que queda atado el token.
 * @returns El token anti-CSRF.
 */
export async function createTestCsrfToken(sesionId: number): Promise<string> {
    const { createCsrfToken } = await import('../modules/autenticacion/token-csrf.js');
    return createCsrfToken(sesionId);
}
