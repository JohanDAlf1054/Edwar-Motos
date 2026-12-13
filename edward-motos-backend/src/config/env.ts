import { z } from 'zod';

/** Prefijo de las claves que el repositorio escribe a propósito (pruebas, CI y e2e). Producción las rechaza. */
export const PREFIJO_CLAVE_DE_PRUEBAS = 'prueba-';

/** Longitud mínima de `JWT_SECRET`, contada sin los espacios de los extremos. */
export const LONGITUD_MINIMA_JWT_SECRET = 32;

/** Mensaje de `PORT` cuando no es un puerto válido. Los mensajes de `env.ts` van todos en español. */
const MENSAJE_PORT = 'Debe ser un número entero decimal entre 1 y 65535.';

/**
 * Trata como ausente una variable opcional vacía, como las que quedan sin completar en `.env`.
 *
 * @param valor - Texto de la variable, o `undefined` si no existe.
 * @returns El texto sin espacios en los extremos, o `undefined` si no queda nada.
 */
function normalizeOptionalText(valor: string | undefined): string | undefined {
    return valor?.trim() || undefined;
}

/**
 * Indica si una clave es una de las que el repositorio escribe a propósito para pruebas, el CI y
 * e2e (empieza por `prueba-`), y que por eso no debe usarse en producción.
 *
 * @param valor - Valor de `JWT_SECRET`.
 * @returns `true` si, sin los espacios de los extremos y sin distinguir mayúsculas, empieza por `prueba-`.
 */
export function isNonProductionSecret(valor: string): boolean {
    return valor.trim().toLowerCase().startsWith(PREFIJO_CLAVE_DE_PRUEBAS);
}

/**
 * Forma de un origen: protocolo, host (nombre, IPv4 o IPv6 entre corchetes) y puerto opcional. `URL`
 * sola admite en el host signos como `,` `;` o comillas, que un navegador nunca envía.
 */
const FORMA_ORIGEN = /^https?:\/\/(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(:\d+)?$/;

/**
 * Indica si un texto es un origen escrito tal como lo envía el navegador en la cabecera `Origin`
 * (`protocolo://host[:puerto]`). Uno casi correcto (barra final, ruta, mayúsculas, puerto por
 * defecto) no sirve, porque la comparación es exacta y nunca coincidiría.
 *
 * @param valor - Texto a comprobar.
 * @returns `true` si es un origen exacto con `http` o `https`, sin `*` ni signos ajenos a un host.
 */
export function isExactOrigin(valor: string): boolean {
    return FORMA_ORIGEN.test(valor) && URL.canParse(valor) && new URL(valor).origin === valor;
}

const textoOpcional = z.string().optional().transform(normalizeOptionalText);

const esquema = z
    .object({
        NODE_ENV: z
            .enum(['development', 'test', 'production'], { error: 'Debe ser development, test o production.' })
            .default('development'),
        // Solo dígitos decimales: `Number()` aceptaría `0x10`, `1e3` o ` 3000 `
        PORT: z
            .string({ error: MENSAJE_PORT })
            .regex(/^\d+$/, { error: MENSAJE_PORT })
            .transform(Number)
            .pipe(
                z
                    .number({ error: MENSAJE_PORT })
                    .min(1, { error: MENSAJE_PORT })
                    .max(65535, { error: MENSAJE_PORT }),
            )
            .default(3000),
        // Clave de firma del JWT (RNF14). El valor no se modifica: solo la longitud ignora los espacios
        JWT_SECRET: z
            .string({ error: 'Es obligatoria. Genérala con el comando indicado en .env.example.' })
            .refine((valor) => valor.trim().length >= LONGITUD_MINIMA_JWT_SECRET, {
                error: `Debe tener al menos ${LONGITUD_MINIMA_JWT_SECRET} caracteres, sin contar los espacios de los extremos. El comando para generarla está en .env.example.`,
            }),
        // Solo se valida el protocolo: `new URL()` rechazaría una cadena de MongoDB con varios nodos
        DATABASE_URL: z
            .string({ error: 'Es obligatoria.' })
            .regex(/^postgres(ql)?:\/\/.+/, { error: 'Debe empezar por postgresql:// o postgres://.' }),
        MONGODB_URI: z
            .string({ error: 'Es obligatoria.' })
            .regex(/^mongodb(\+srv)?:\/\/.+/, { error: 'Debe empezar por mongodb:// o mongodb+srv://.' }),
        // Datos del Administrador inicial. Opcionales para que la API arranque sin ellos: el seed
        // los exige y valida solo cuando va a crear ese usuario
        ADMIN_NOMBRE: textoOpcional,
        ADMIN_IDENTIFICACION: textoOpcional,
        ADMIN_CORREO: textoOpcional,
        // Dominio autorizado del frontend (RNF15). Sin él no se envía ninguna cabecera CORS
        CORS_ORIGIN: textoOpcional.refine((valor) => valor === undefined || isExactOrigin(valor), {
            error: 'Debe ser un origen exacto (protocolo://host[:puerto]): con http o https, en minúsculas y sin «*», ruta, barra final ni puerto por defecto.',
        }),
    })
    .refine((datos) => !(datos.NODE_ENV === 'production' && isNonProductionSecret(datos.JWT_SECRET)), {
        error: `En producción no se admite una clave que empiece por «${PREFIJO_CLAVE_DE_PRUEBAS}»: genera una propia.`,
        path: ['JWT_SECRET'],
    });

const resultado = esquema.safeParse(process.env);

if (!resultado.success) {
    // Solo salen los mensajes por variable: nunca el valor recibido (puede traer claves o contraseñas)
    console.error('Variables de entorno inválidas:', z.flattenError(resultado.error).fieldErrors);
    process.exit(1);
}

export const env = resultado.data;
