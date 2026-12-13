// Carga idempotente de los datos iniciales (sección 8 del modelo de datos).
// Ningún `create` envía `id`: las llaves son GENERATED ALWAYS y las asigna PostgreSQL.
import { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { generateTemporaryPassword, hashPassword } from '../modules/usuarios/contrasena.js';
import { listPermissions, MARCAS_INICIALES, NOMBRE_ROL_ADMINISTRADOR, ROLES_PREDETERMINADOS } from './initial-data.js';

const MINUTOS_VIGENCIA_TEMPORAL = 30; // RF10
// `maxWait`: Prisma espera 2 s por defecto para empezar una transacción, menos de lo que
// `db/prisma.ts` da para abrir la conexión (5 s). `timeout`: incluye la espera del candado
const OPCIONES_TRANSACCION = { maxWait: 10_000, timeout: 30_000 };
// Identifica el candado consultivo de la semilla dentro de la base; el valor es arbitrario
const CANDADO_SEMILLA = 49_150_001;
// Lo que queda al leer como UTF-8 un archivo guardado con otra codificación
const CARACTER_ILEGIBLE = '�';

/** El cliente de Prisma o una de sus transacciones. */
type BaseDeDatos = Prisma.TransactionClient;

export interface VariablesAdministrador {
    ADMIN_NOMBRE?: string | undefined;
    ADMIN_IDENTIFICACION?: string | undefined;
    ADMIN_CORREO?: string | undefined;
}

export interface OpcionesSeed {
    administrador: VariablesAdministrador;
    esProduccion: boolean;
}

export type ResultadoAdministrador =
    | { creado: false }
    | { creado: true; correo: string; contrasenaTemporal: string };

const FALTA = 'falta definirla';

/**
 * Indica si un texto se leyó con la codificación correcta.
 *
 * @param texto - Texto leído de una variable de entorno.
 * @returns `false` si tiene el carácter que sustituye a los bytes que no son UTF-8.
 */
function isReadableText(texto: string): boolean {
    return !texto.includes(CARACTER_ILEGIBLE);
}

const esquemaAdministrador = z.object({
    ADMIN_NOMBRE: z
        .string(FALTA)
        .trim()
        .min(1, FALTA)
        .max(120, 'admite hasta 120 caracteres')
        .refine(isReadableText, 'tiene caracteres ilegibles: guarda el archivo .env en UTF-8'),
    ADMIN_IDENTIFICACION: z.string(FALTA).regex(/^[0-9]{6,10}$/, 'debe tener entre 6 y 10 dígitos'),
    ADMIN_CORREO: z
        .string(FALTA)
        .trim()
        .toLowerCase()
        .pipe(z.email('no es un correo válido').max(254, 'admite hasta 254 caracteres')),
});

/**
 * Crea los permisos de la Tabla 1 de la ERS que todavía no existan.
 *
 * @param db - Cliente de Prisma o transacción.
 * @returns La cantidad de permisos creados.
 * @throws Si falla la escritura en PostgreSQL.
 */
export async function seedPermissions(db: BaseDeDatos): Promise<number> {
    const { count } = await db.permiso.createMany({ data: listPermissions(), skipDuplicates: true });
    return count;
}

/**
 * Crea los roles Administrador y Técnico si no existen, y les asigna sus permisos por defecto.
 * Al Administrador se le repone en cada ejecución lo que le falte. Al Técnico solo se le asignan
 * si no tiene ninguno (recién creado), para no revertir los cambios hechos desde la aplicación.
 * Necesita los permisos ya cargados.
 *
 * @param db - Cliente de Prisma o transacción.
 * @returns La cantidad de roles creados y de asignaciones de permisos creadas.
 * @throws Si falla una consulta o una escritura en PostgreSQL.
 */
export async function seedDefaultRoles(db: BaseDeDatos): Promise<{ roles: number; asignaciones: number }> {
    const permisos = await db.permiso.findMany();
    let roles = 0;
    let asignaciones = 0;

    for (const definicion of ROLES_PREDETERMINADOS) {
        // El nombre de rol es único sin distinguir mayúsculas (índice rol_nombre_uk)
        let rol = await db.rol.findFirst({
            where: { nombre: { equals: definicion.nombre, mode: 'insensitive' } },
        });
        if (!rol) {
            rol = await db.rol.create({
                data: { nombre: definicion.nombre, descripcion: definicion.descripcion, esPredeterminado: true },
            });
            roles++;
        }

        const rolId = rol.id;
        if (!definicion.completarSiempre && (await db.rolPermiso.count({ where: { rolId } })) > 0) {
            continue;
        }

        const { count } = await db.rolPermiso.createMany({
            data: permisos.filter(definicion.includesPermission).map((permiso) => ({ rolId, permisoId: permiso.id })),
            skipDuplicates: true,
        });
        asignaciones += count;
    }

    return { roles, asignaciones };
}

/**
 * Crea la fila única de configuración, con 60 minutos de inactividad y sin logotipo (RF21).
 * Si ya existe, no cambia sus valores.
 *
 * @param db - Cliente de Prisma o transacción.
 * @returns 1 si creó la fila, 0 si ya existía.
 * @throws Si falla la escritura en PostgreSQL.
 */
export async function seedConfiguration(db: BaseDeDatos): Promise<number> {
    // La tabla no es de identidad: el id (1) y los demás valores salen de los DEFAULT
    const { count } = await db.configuracionSistema.createMany({ data: [{}], skipDuplicates: true });
    return count;
}

/**
 * Crea, activas y sin logo, las marcas de RF49 cuyo nombre normalizado no exista. Las existentes
 * no se editan ni se reactivan.
 *
 * @param db - Cliente de Prisma o transacción.
 * @returns La cantidad de marcas creadas.
 * @throws Si falla la escritura en PostgreSQL.
 */
export async function seedBrands(db: BaseDeDatos): Promise<number> {
    const { count } = await db.marcaMotocicleta.createMany({
        data: MARCAS_INICIALES.map((nombre) => ({ nombre, nombreNormalizado: nombre.toLowerCase() })),
        skipDuplicates: true,
    });
    return count;
}

/**
 * Valida las variables del Administrador inicial.
 *
 * @param variables - `ADMIN_NOMBRE`, `ADMIN_IDENTIFICACION` y `ADMIN_CORREO`.
 * @returns Los datos listos para guardar, con el correo en minúsculas.
 * @throws Si falta alguna o tiene un formato inválido; el mensaje las enumera.
 */
export function parseAdministratorData(variables: VariablesAdministrador): {
    nombre: string;
    identificacion: string;
    correo: string;
} {
    const resultado = esquemaAdministrador.safeParse(variables);
    if (!resultado.success) {
        const detalle = resultado.error.issues.map((issue) => `${String(issue.path[0])} ${issue.message}`);
        throw new Error(`No se puede crear el Administrador inicial: ${detalle.join('; ')}.`);
    }

    const { ADMIN_NOMBRE, ADMIN_IDENTIFICACION, ADMIN_CORREO } = resultado.data;
    return { nombre: ADMIN_NOMBRE, identificacion: ADMIN_IDENTIFICACION, correo: ADMIN_CORREO };
}

/**
 * Crea el Administrador inicial con una contraseña temporal que vence a los 30 minutos y exige
 * cambiarla (RF15). Si ya hay un usuario activo con el rol Administrador, no hace nada.
 * Necesita los roles ya cargados.
 *
 * @param db - Cliente de Prisma o transacción.
 * @param opciones - Variables del Administrador y si el ambiente es de producción.
 * @returns `creado: false`, o el correo y la contraseña temporal en texto plano del usuario nuevo.
 * @throws Si es producción (aún no se puede enviar la contraseña por correo), si faltan variables o
 * son inválidas, si la identificación o el correo ya son de otro usuario, si no existe el rol
 * Administrador o si falla PostgreSQL.
 */
export async function seedInitialAdmin(db: BaseDeDatos, opciones: OpcionesSeed): Promise<ResultadoAdministrador> {
    const esRolAdministrador = { nombre: { equals: NOMBRE_ROL_ADMINISTRADOR, mode: 'insensitive' as const } };

    const activos = await db.usuario.count({ where: { estado: 'ACTIVO', rol: esRolAdministrador } });
    if (activos > 0) {
        return { creado: false };
    }

    // La contraseña solo se puede entregar por consola, y en producción quedaría en los logs
    if (opciones.esProduccion) {
        throw new Error(
            'No se puede crear el Administrador inicial en producción: todavía no existe el envío por ' +
                'correo de la contraseña temporal.',
        );
    }

    const datos = parseAdministratorData(opciones.administrador);

    const repetido = await db.usuario.findFirst({
        where: { OR: [{ identificacion: datos.identificacion }, { correo: datos.correo }] },
    });
    if (repetido) {
        const campo = repetido.identificacion === datos.identificacion ? 'ADMIN_IDENTIFICACION' : 'ADMIN_CORREO';
        throw new Error(
            `No se puede crear el Administrador inicial: ${campo} ya pertenece a otro usuario, que no se modifica.`,
        );
    }

    const rol = await db.rol.findFirstOrThrow({ where: esRolAdministrador });
    const contrasenaTemporal = generateTemporaryPassword();
    const contrasenaHash = await hashPassword(contrasenaTemporal);

    await db.usuario.create({
        data: {
            ...datos,
            contrasenaHash,
            rolId: rol.id,
            requiereCambioContrasena: true,
            contrasenaTemporalVence: new Date(Date.now() + MINUTOS_VIGENCIA_TEMPORAL * 60_000),
        },
    });

    return { creado: true, correo: datos.correo, contrasenaTemporal };
}

/**
 * Convierte en texto el motivo de un fallo de la semilla. Un rechazo de conexión llega como un
 * `AggregateError` sin mensaje: el detalle está en los errores que agrupa.
 *
 * @param error - Lo que se haya lanzado.
 * @returns El mensaje; si está vacío, el de los errores agrupados, el código o el nombre del error.
 */
export function describeError(error: unknown): string {
    if (!(error instanceof Error)) {
        return String(error);
    }
    if (error.message.trim()) {
        return error.message;
    }
    if (error instanceof AggregateError && error.errors.length > 0) {
        return error.errors.map(describeError).join('; ');
    }
    return 'code' in error ? String(error.code) : error.name;
}

/**
 * Hace esperar a las demás ejecuciones de la semilla hasta que termine la transacción actual, para
 * que dos a la vez no creen cada una lo que la otra todavía no ha confirmado.
 *
 * @param tx - Transacción en la que se toma el candado; se libera sola al terminarla.
 * @returns Una promesa que se resuelve al tener el candado.
 * @throws Si falla PostgreSQL.
 */
async function acquireSeedLock(tx: BaseDeDatos): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CANDADO_SEMILLA})`;
}

/**
 * Carga todos los datos iniciales. Primero confirma en una transacción los datos fijos (permisos,
 * roles, configuración y marcas) y después, en otra, crea el Administrador, para que un fallo en ese
 * paso no deshaga lo anterior. Las dos toman el candado de la semilla, así que las ejecuciones
 * simultáneas van en fila. La contraseña temporal se escribe solo después de confirmar el usuario.
 *
 * @param client - Cliente de Prisma.
 * @param opciones - Variables del Administrador y si el ambiente es de producción.
 * @param write - Destino de los mensajes; por defecto, la consola.
 * @returns Una promesa que se resuelve al terminar.
 * @throws Si falla la carga de los datos fijos (no queda nada de ellos) o la del Administrador
 * (los datos fijos permanecen). Ver `seedInitialAdmin`.
 */
export async function runSeed(
    client: PrismaClient,
    opciones: OpcionesSeed,
    write: (mensaje: string) => void = console.log,
): Promise<void> {
    const creados = await client.$transaction(async (tx) => {
        await acquireSeedLock(tx);
        return {
            permisos: await seedPermissions(tx),
            ...(await seedDefaultRoles(tx)),
            configuracion: await seedConfiguration(tx),
            marcas: await seedBrands(tx),
        };
    }, OPCIONES_TRANSACCION);
    write(
        `Datos fijos listos. Creados: ${creados.permisos} permisos, ${creados.roles} roles, ` +
            `${creados.asignaciones} asignaciones de permisos, ${creados.configuracion} fila de configuración ` +
            `y ${creados.marcas} marcas.`,
    );

    // La comprobación de que no hay un Administrador y su creación van bajo el mismo candado
    const administrador = await client.$transaction(async (tx) => {
        await acquireSeedLock(tx);
        return seedInitialAdmin(tx, opciones);
    }, OPCIONES_TRANSACCION);
    if (!administrador.creado) {
        write('Ya existe un Administrador activo: no se creó otro.');
        return;
    }

    write(`Administrador inicial creado: ${administrador.correo}`);
    write(
        `Contraseña temporal (vence en ${MINUTOS_VIGENCIA_TEMPORAL} minutos y no se vuelve a mostrar): ` +
            administrador.contrasenaTemporal,
    );
}
