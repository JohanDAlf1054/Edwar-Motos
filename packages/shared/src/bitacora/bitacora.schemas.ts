import { z } from 'zod';
import { createStrictObjectSchema } from '../comunes/estricto.js';
import { idSchema } from '../comunes/identificador.js';
import { createTextSchema } from '../comunes/texto.js';
import { estadoOrdenSchema, estadoProcedimientoSchema } from '../enums.js';

/**
 * Formas de texto que la bitácora nunca guarda (RNF16, «sin información sensible del usuario»): un hash
 * de contraseña (argon2: `$argon2id$`, `$argon2i$`, `$argon2d$`; bcrypt: `$2b$10$` seguido de sus 53
 * caracteres), un token con forma de JWT (tres segmentos base64url separados por puntos, el primero
 * con la cabecera `eyJ`) y una dirección de correo (un dominio con punto y un sufijo de al menos dos
 * letras). Es un respaldo de la estructura de la entrada, que no tiene campos para esos datos, y no
 * detecta cualquier secreto. Las formas son estrictas para no rechazar textos de un taller como
 * «Torque 25@3.5» o «Ajuste 10@1.5Nm», y ninguna empieza con un cuantificador sin ancla, que haría
 * lenta la búsqueda en un texto largo.
 */
const FORMAS_SENSIBLES: readonly RegExp[] = [
    /\$(?:argon2(?:id|i|d)\$|2[aby]\$\d{2}\$[./A-Za-z0-9]{53})/i,
    /eyJ[\w-]+\.[\w-]+\.[\w-]*/,
    /[^\s@]@[^\s@]+\.[A-Za-z]{2,}/,
];

/**
 * Crea el esquema de un texto libre de la bitácora: el de `createTextSchema` (recortado, en NFC y sin
 * caracteres de control ni invisibles) que además rechaza un hash de contraseña, un token con forma de
 * JWT o una dirección de correo.
 *
 * @param opciones - Límite de largo del texto saneado.
 * @param opciones.max - Largo máximo; es obligatorio.
 * @returns Un esquema de Zod que devuelve el texto saneado.
 * @throws {RangeError} Si `max` no es un entero mayor o igual que 1.
 */
export function createAuditTextSchema({ max }: { max: number }) {
    return createTextSchema({ max }).refine(
        // Un texto que ya excede el máximo se rechaza por su largo: no se gasta tiempo buscándole datos sensibles
        (texto) => texto.length > max || !FORMAS_SENSIBLES.some((forma) => forma.test(texto)),
        { error: 'No puede contener contraseñas, tokens ni correos.' },
    );
}

/** Campos de un rol cuya edición queda en la bitácora (HU-033 y HU-034). */
export const CAMPOS_ROL_EDITADOS = Object.freeze(['NOMBRE', 'DESCRIPCION', 'PERMISOS'] as const);
export const campoRolEditadoSchema = z.enum(CAMPOS_ROL_EDITADOS);
export type CampoRolEditado = z.infer<typeof campoRolEditadoSchema>;

/**
 * Identificador del registro afectado, como texto: el ObjectId de una orden (24 caracteres
 * hexadecimales) o el id numérico, sin ceros a la izquierda, de un rol o de un usuario. Rechaza
 * cualquier otro texto para que el campo no pueda llevar datos libres.
 */
export const registroIdBitacoraSchema = z.string().refine(
    (id) => /^[0-9a-f]{24}$/i.test(id) || (/^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id))),
    { error: 'Debe ser un ObjectId o un id numérico.' },
);

/** Campos que toda entrada de la bitácora lleva, sea cual sea su acción. */
const camposComunes = {
    registroId: registroIdBitacoraSchema,
    registroEtiqueta: createAuditTextSchema({ max: 120 }),
    usuarioId: idSchema,
    eventoId: idSchema.optional(),
};

/**
 * Entrada del registro de una acción crítica en la bitácora general (RNF16): una unión discriminada
 * por `accion` cuyas ramas fijan el `modulo` que le corresponde y los datos del cambio. No tiene
 * `detalle` ni `fecha`: el servicio compone el primero y el servidor pone la segunda. Cada rama es un
 * objeto estricto, así que un campo de más se rechaza.
 */
export const entradaBitacoraSchema = z.discriminatedUnion('accion', [
    createStrictObjectSchema({
        ...camposComunes,
        modulo: z.literal('ORDENES_SERVICIO'),
        accion: z.literal('CAMBIO_ESTADO'),
        estadoAnterior: estadoOrdenSchema,
        estadoNuevo: estadoOrdenSchema,
    }),
    createStrictObjectSchema({
        ...camposComunes,
        modulo: z.literal('ORDENES_SERVICIO'),
        accion: z.literal('CAMBIO_ESTADO_PROCEDIMIENTO'),
        procedimiento: createAuditTextSchema({ max: 120 }),
        estadoAnterior: estadoProcedimientoSchema,
        estadoNuevo: estadoProcedimientoSchema,
    }),
    createStrictObjectSchema({
        ...camposComunes,
        modulo: z.literal('ROLES'),
        accion: z.literal('CREACION'),
    }),
    createStrictObjectSchema({
        ...camposComunes,
        modulo: z.literal('ROLES'),
        accion: z.literal('EDICION'),
        camposModificados: z
            .array(campoRolEditadoSchema)
            .min(1)
            .refine((campos) => new Set(campos).size === campos.length, { error: 'No puede repetir campos.' }),
    }),
    createStrictObjectSchema({
        ...camposComunes,
        modulo: z.literal('ROLES'),
        accion: z.literal('ELIMINACION'),
    }),
    createStrictObjectSchema({
        ...camposComunes,
        modulo: z.literal('USUARIOS'),
        accion: z.literal('CAMBIO_ROL'),
        rolAnterior: createAuditTextSchema({ max: 100 }),
        rolNuevo: createAuditTextSchema({ max: 100 }),
    }),
    createStrictObjectSchema({
        ...camposComunes,
        modulo: z.literal('USUARIOS'),
        accion: z.literal('FALLO_ENVIO_CORREO'),
        motivo: createAuditTextSchema({ max: 300 }),
    }),
]);

/** Entrada ya validada y saneada de un registro de la bitácora. */
export type EntradaBitacora = z.output<typeof entradaBitacoraSchema>;

/** Entrada tal como la escribe quien llama al servicio, antes de validarla (`usuarioId` puede ser texto de dígitos). */
export type EntradaBitacoraInput = z.input<typeof entradaBitacoraSchema>;
