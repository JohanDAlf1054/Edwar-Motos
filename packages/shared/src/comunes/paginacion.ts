import { z } from 'zod';
import { createStrictObjectSchema } from './estricto.js';
import { parsePositiveIntegerText } from './identificador.js';
import { createTextSchema } from './texto.js';

/** Registros por página que admite un listado (RNF19, HT-19). */
export const TAMANOS_PAGINA = Object.freeze([10, 15, 20, 30] as const);
export const tamanoPaginaSchema = z.literal(TAMANOS_PAGINA, { error: 'Debe ser 10, 15, 20 o 30.' });
export type TamanoPagina = z.infer<typeof tamanoPaginaSchema>;

/** Registros por página cuando la consulta no lo dice (RNF19). */
export const TAMANO_PAGINA_POR_DEFECTO: TamanoPagina = 10;
/** Página más alta que se acepta: acota el salto de la consulta, para que un valor enorme dé 400 y no 500. */
export const PAGINA_MAXIMA = 1_000_000;
/** Largo máximo del texto de búsqueda de un listado. */
export const BUSQUEDA_MAXIMA = 100;

const MENSAJE_PAGINA = `Debe ser un número entero entre 1 y ${PAGINA_MAXIMA}.`;

/** Regla común de la página: `abort` evita repetir el mismo mensaje cuando un valor incumple varias a la vez. */
const OPCIONES_PAGINA = { error: MENSAJE_PAGINA, abort: true };

/**
 * Número de página de la consulta: entero entre 1 y `PAGINA_MAXIMA`, como número o como texto de dígitos (la
 * query string). Sin valor es 1. No usa `z.coerce`, que convertiría `""` en 0.
 */
export const paginaSchema = z
    .preprocess(
        parsePositiveIntegerText,
        z.number({ error: MENSAJE_PAGINA }).int(OPCIONES_PAGINA).min(1, OPCIONES_PAGINA).max(PAGINA_MAXIMA, OPCIONES_PAGINA),
    )
    .default(1);

/** Tamaño de página de la consulta: uno de `TAMANOS_PAGINA`, como número o como texto de dígitos. */
export const tamanoConsultaSchema = z
    .preprocess(parsePositiveIntegerText, tamanoPaginaSchema)
    .default(TAMANO_PAGINA_POR_DEFECTO);

/**
 * Convierte un texto de búsqueda vacío en «sin búsqueda», para que ningún repositorio tenga que distinguir
 * los dos casos.
 *
 * @param texto - Texto ya saneado.
 * @returns El mismo texto, o `undefined` si está vacío.
 */
function omitEmptyText(texto: string): string | undefined {
    return texto === '' ? undefined : texto;
}

/** Texto de búsqueda de un listado: saneado, de hasta `BUSQUEDA_MAXIMA` caracteres y opcional. */
export const busquedaSchema = createTextSchema({ min: 0, max: BUSQUEDA_MAXIMA }).transform(omitEmptyText).optional();

/**
 * Crea el esquema de la query string de un listado: `pagina`, `tamano` y `busqueda`, más los filtros propios del
 * listado. Es estricto, así que un parámetro desconocido se rechaza. Los tres parámetros comunes no se pueden
 * redefinir: se aplican después de los filtros.
 *
 * @param filtros - Campos propios del listado y el esquema de cada uno; por defecto, ninguno.
 * @returns El esquema, para `validateRequest({ query })`.
 */
export function createListQuerySchema<Filtros extends z.core.$ZodShape = Record<never, never>>(filtros?: Filtros) {
    return createStrictObjectSchema({
        ...(filtros as Filtros),
        pagina: paginaSchema,
        tamano: tamanoConsultaSchema,
        busqueda: busquedaSchema,
    });
}

/** Qué página se pide: lo que necesita un repositorio para calcular su salto. */
export interface PaginaSolicitada {
    pagina: number;
    tamano: TamanoPagina;
}

/** Respuesta de un listado paginado. */
export interface PaginaListado<Registro> extends PaginaSolicitada {
    registros: Registro[];
    /** Registros que cumplen la búsqueda y los filtros, en todas las páginas. */
    total: number;
}

/**
 * Crea el esquema de la respuesta de un listado: `{ registros, total, pagina, tamano }`. Los números son
 * estrictos (un `"10"` es un contrato roto) y un campo de más se ignora, como en las demás respuestas.
 *
 * @param registroSchema - Esquema de cada registro del listado.
 * @returns El esquema de la respuesta.
 */
export function createPageSchema<Registro extends z.ZodType>(registroSchema: Registro) {
    return z.object({
        registros: z.array(registroSchema),
        total: z.number().int().min(0),
        pagina: z.number().int().min(1),
        tamano: tamanoPaginaSchema,
    });
}

/**
 * Calcula cuántas páginas tiene un listado. Un listado sin registros tiene una página (vacía).
 *
 * @param total - Registros que cumplen la búsqueda y los filtros.
 * @param tamano - Registros por página; mayor que 0.
 * @returns El total de páginas, 1 como mínimo.
 */
export function calculateTotalPages(total: number, tamano: number): number {
    return Math.max(1, Math.ceil(total / tamano));
}
