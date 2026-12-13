import { errorCampoSchema, type ErrorCampo } from '@edwar-motos/shared';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { ApiError } from '../errors/api-error.js';

/** Esquemas con los que se valida cada parte de la petición; todos son opcionales. */
export type RequestSchemas = {
    body?: z.ZodType;
    query?: z.ZodType;
    params?: z.ZodType;
};

/** Valores ya validados (con coerciones aplicadas y claves desconocidas descartadas). */
export type ValidatedInput = {
    body?: unknown;
    query?: unknown;
    params?: unknown;
};

const CAMPO_RAIZ: Record<keyof RequestSchemas, string> = {
    body: 'cuerpo',
    query: 'consulta',
    params: 'parametros',
};
const MENSAJE_GENERICO = 'Valor no válido.';
const MENSAJE_CLAVE_DESCONOCIDA = 'Campo no permitido.';

/** Máximo de errores por campo que se devuelven; el resto se descarta, para acotar el tamaño de la respuesta. */
export const MAX_ERRORES_VALIDACION = 50;
/** Máximo de caracteres de un nombre de campo; el nombre viene de las claves que envía quien llama. */
export const MAX_LARGO_CAMPO = 100;

/** Tipos de esquema que solo envuelven a otro y se atraviesan al buscar el objeto. */
const ENVOLTORIOS = new Set(['optional', 'nullable', 'default', 'prefault', 'nonoptional', 'readonly']);
/** Tope de envoltorios que se atraviesan, por si un `z.lazy` se devuelve a sí mismo. */
const MAX_PROFUNDIDAD_ENVOLTORIOS = 20;

/**
 * Busca el objeto que hay dentro de un esquema, atravesando `.optional()`, `.nullable()`, `.default()`,
 * `.prefault()`, `.nonoptional()`, `.readonly()` y `z.lazy()`, y avisa si en el camino hay un `.catch()`.
 * Se compara por el tipo que declara el esquema (`def.type`) y no con `instanceof`, para que la
 * comprobación no dependa de que haya una sola copia de Zod en el proyecto.
 *
 * @param esquema - Esquema de una parte de la petición.
 * @returns La definición del objeto (o `undefined` si el esquema no es un objeto ni lo envuelve) y si
 *   algún envoltorio es un `.catch()`.
 */
function findObjectDefinition(esquema: z.core.$ZodType): { objeto: z.core.$ZodObjectDef | undefined; tieneCatch: boolean } {
    let actual = esquema;
    let tieneCatch = false;
    for (let i = 0; i < MAX_PROFUNDIDAD_ENVOLTORIOS; i++) {
        const definicion = actual._zod.def;
        if (definicion.type === 'catch') {
            tieneCatch = true;
            actual = (definicion as unknown as { innerType: z.core.$ZodType }).innerType;
        } else if (ENVOLTORIOS.has(definicion.type)) {
            actual = (definicion as unknown as { innerType: z.core.$ZodType }).innerType;
        } else if (definicion.type === 'lazy') {
            actual = (definicion as unknown as { getter: () => z.core.$ZodType }).getter();
        } else {
            break;
        }
    }
    const definicion = actual._zod.def;
    return { objeto: definicion.type === 'object' ? (definicion as z.core.$ZodObjectDef) : undefined, tieneCatch };
}

/**
 * Comprueba que el esquema de una parte de la petición no deja pasar datos que debe rechazar:
 *
 * - Un objeto debe rechazar los campos desconocidos. Un `z.object` normal los descarta en silencio, y
 *   así un campo que el usuario no puede cambiar (`estado`, `total`) pasaría sin avisar; un objeto
 *   estricto (`z.strictObject`, `createStrictObjectSchema`) los rechaza con 400.
 * - No puede llevar `.catch()`, que convierte en un valor válido cualquier dato inválido y deja pasar
 *   la petición con un valor que el usuario no envió.
 *
 * Revisa el objeto de nivel superior, también cuando lleva `.refine()` o está envuelto en `.optional()`,
 * `.nullable()`, `.default()`, `.prefault()`, `.nonoptional()`, `.readonly()` o `z.lazy()`. No ve los
 * objetos anidados ni los de una unión, un `pipe`, un `transform` o una intersección, que quedan a
 * cargo de quien escribe el esquema. Los esquemas que no son un objeto (un `z.string()`, un arreglo)
 * no se revisan, salvo por el `.catch()`.
 *
 * @param parte - Parte de la petición a la que pertenece el esquema.
 * @param esquema - Esquema que se comprueba.
 * @throws {Error} Si es un objeto cuyo `catchall` no es `never`, es decir, que no es estricto, o si lleva
 *   `.catch()`. Es un error de programación que se detecta al montar la ruta, no una respuesta HTTP.
 */
function assertStrictObjectSchema(parte: keyof RequestSchemas, esquema: z.ZodType): void {
    const { objeto, tieneCatch } = findObjectDefinition(esquema);
    if (tieneCatch) {
        throw new Error(
            `El esquema de «${CAMPO_RAIZ[parte]}» usa .catch(), que da por válido un dato inválido: no se admite en una petición.`,
        );
    }
    if (objeto && objeto.catchall?._zod.def.type !== 'never') {
        throw new Error(
            `El esquema de «${CAMPO_RAIZ[parte]}» es un objeto que ignora los campos desconocidos: usa createStrictObjectSchema o z.strictObject.`,
        );
    }
}

/**
 * Recorta un texto a un máximo de caracteres contados por puntos de código, para no partir por la
 * mitad un carácter fuera del plano básico (un emoji) y dejar un sustituto suelto.
 *
 * @param texto - Texto que se recorta.
 * @param maximo - Máximo de puntos de código.
 * @returns El texto, o sus primeros `maximo` puntos de código.
 */
function truncateByCodePoints(texto: string, maximo: number): string {
    let resultado = '';
    let cantidad = 0;
    for (const caracter of texto) {
        if (cantidad === maximo) {
            break;
        }
        resultado += caracter;
        cantidad++;
    }
    return resultado;
}

/**
 * Convierte los problemas de Zod de una parte de la petición en errores por campo.
 *
 * - `campo` es la ruta con puntos (`vehiculo.placa`, `procedimientos.0.id`), recortada a
 *   `MAX_LARGO_CAMPO` caracteres. Si el problema es de toda la parte (por ejemplo, el cuerpo no es
 *   un objeto), o si la ruta no tiene texto visible (una clave vacía o de caracteres invisibles),
 *   se usa `cuerpo`, `consulta` o `parametros`.
 * - Una clave desconocida (`unrecognized_keys`) produce un error por cada clave, con un mensaje
 *   fijo: el de Zod lista todas las claves recibidas, y repetirlo por clave haría crecer la
 *   respuesta de forma cuadrática.
 * - Un mensaje sin texto visible se cambia por uno genérico, porque el formato de error lo exige.
 * - Se devuelven como máximo `MAX_ERRORES_VALIDACION` errores.
 *
 * @param parte - Parte de la petición que se validó.
 * @param problemas - Problemas devueltos por Zod.
 * @returns Los errores por campo, en el orden de Zod.
 */
function toFieldErrors(parte: keyof RequestSchemas, problemas: z.core.$ZodIssue[]): ErrorCampo[] {
    return problemas
        .flatMap((problema) => {
            const ruta = problema.path.map(String);
            const desconocida = problema.code === 'unrecognized_keys';
            const rutas = desconocida ? problema.keys.map((clave) => [...ruta, clave]) : [ruta];
            const mensaje = desconocida ? MENSAJE_CLAVE_DESCONOCIDA : problema.message;

            return rutas.map((segmentos) => ({
                campo: truncateByCodePoints(segmentos.join('.'), MAX_LARGO_CAMPO),
                mensaje: errorCampoSchema.shape.mensaje.safeParse(mensaje).success ? mensaje : MENSAJE_GENERICO,
            }));
        })
        .slice(0, MAX_ERRORES_VALIDACION)
        .map(({ campo, mensaje }) => ({
            campo: errorCampoSchema.shape.campo.safeParse(campo).success ? campo : CAMPO_RAIZ[parte],
            mensaje,
        }));
}

/**
 * Crea un middleware que valida con Zod el cuerpo, la query string y los parámetros de la ruta.
 *
 * Valida todas las partes que tengan esquema y reúne los errores de todas, no solo los de la
 * primera que falla. No modifica la petición (en Express 5 `req.query` es de solo lectura): lo
 * validado queda en `res.locals.validado`, que se lee con `getValidatedInput`. Admite esquemas
 * con refinamientos asíncronos.
 *
 * @param esquemas - Esquema de cada parte; las partes sin esquema no se validan ni se guardan. Un
 *   esquema de objeto debe ser estricto (ver `assertStrictObjectSchema`).
 * @returns El middleware, que debe ir después de la autenticación y la autorización.
 * @throws {Error} Al crearlo, si el esquema de alguna parte es un objeto que no es estricto.
 * @throws {ApiError} `VALIDACION` (400), con la lista de errores por campo, si alguna parte no cumple su esquema
 *   (la lanza el middleware que devuelve, no esta función).
 */
export function validateRequest(esquemas: RequestSchemas) {
    for (const parte of ['body', 'query', 'params'] as const) {
        const esquema = esquemas[parte];
        if (esquema) {
            assertStrictObjectSchema(parte, esquema);
        }
    }

    /**
     * Valida la petición y guarda el resultado, o rechaza con el error de validación.
     *
     * @param req - Petición con las partes a validar.
     * @param res - Respuesta, donde se guarda lo validado.
     * @param next - Continúa con el controlador.
     * @returns Una promesa que se resuelve cuando se llamó a `next`.
     */
    return async function validateIncomingRequest(req: Request, res: Response, next: NextFunction): Promise<void> {
        const validado: ValidatedInput = {};
        const errores: ErrorCampo[] = [];

        for (const parte of ['body', 'query', 'params'] as const) {
            const esquema = esquemas[parte];
            if (!esquema) {
                continue;
            }

            const resultado = await esquema.safeParseAsync(req[parte]);
            if (resultado.success) {
                validado[parte] = resultado.data;
            } else {
                errores.push(...toFieldErrors(parte, resultado.error.issues));
            }
        }

        if (errores.length > 0) {
            throw new ApiError('VALIDACION', 'Los datos enviados no son válidos.', errores);
        }

        res.locals.validado = validado;
        next();
    };
}

/**
 * Lee lo que dejó `validateRequest` en la respuesta.
 *
 * @param res - Respuesta de una ruta que pasó por `validateRequest`.
 * @returns Los valores validados, tipados como `T` (el llamador conoce los esquemas de su ruta).
 * @throws {Error} Si la ruta no usa `validateRequest`: es un error de programación.
 */
export function getValidatedInput<T extends ValidatedInput>(res: Response): T {
    if (res.locals.validado === undefined) {
        throw new Error('La ruta no pasó por validateRequest');
    }
    return res.locals.validado as T;
}
