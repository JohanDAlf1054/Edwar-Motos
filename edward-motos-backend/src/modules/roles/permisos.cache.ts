/** Vida máxima de lo guardado de un usuario: pasado este plazo desde su lectura se vuelve a consultar (HT-18). */
export const VIDA_MAXIMA_PERMISOS_MS = 60_000;

/** Tope de usuarios guardados a la vez: al llenarse se descarta el más antiguo. Es solo una cota de memoria. */
export const MAX_ENTRADAS_PERMISOS = 1000;

/** Lo que devuelve quien carga el valor de un usuario: el valor y el rol con el que se guarda. */
export interface ValorCargado<T> {
    valor: T;
    /** Id del rol del usuario, para invalidar por rol; `null` si el valor no debe guardarse. */
    rolId: number | null;
}

/** Opciones de `createPermissionCache`. */
export interface OpcionesCachePermisos {
    /** Vida máxima de una entrada, en milisegundos; por defecto `VIDA_MAXIMA_PERMISOS_MS`. */
    vidaMaximaMs?: number;
    /** Tope de entradas; por defecto `MAX_ENTRADAS_PERMISOS`. */
    maxEntradas?: number;
    /** Reloj en milisegundos; por defecto `Date.now`, que las pruebas controlan con `vi.setSystemTime`. */
    ahora?: () => number;
}

/** La caché de lo que un usuario puede hacer (rol y permisos). */
export interface CachePermisos<T> {
    /**
     * Devuelve el valor de un usuario desde la caché o, si no está o venció, desde `cargar`.
     *
     * @param usuarioId - Id del usuario.
     * @param cargar - Consulta el valor a la fuente; solo se llama si hace falta.
     * @returns El valor del usuario.
     * @throws Lo que lance `cargar`: un fallo no se guarda, y la siguiente lectura vuelve a intentar.
     */
    get: (usuarioId: number, cargar: () => Promise<ValorCargado<T>>) => Promise<T>;
    /** Descarta lo guardado de un usuario, y la consulta en vuelo de ese usuario. */
    invalidateUser: (usuarioId: number) => void;
    /** Descarta lo guardado de todos los usuarios de un rol, y toda consulta en vuelo. */
    invalidateRole: (rolId: number) => void;
    /** Descarta todo lo guardado y toda consulta en vuelo. */
    invalidateAll: () => void;
    /** Cantidad de usuarios guardados ahora (para las pruebas). */
    size: () => number;
}

interface Entrada<T> {
    rolId: number;
    valor: T;
    leidoEn: number;
}

/**
 * Crea una caché en memoria de lo que cada usuario puede hacer (HT-18). Una entrada por usuario, con vida
 * máxima y un tope de entradas. Es una red de seguridad para lo que cambia sin pasar por la aplicación; lo
 * normal es la invalidación expresa, que se llama después de confirmar la transacción que cambió los datos.
 *
 * Una lectura que empezó antes de una invalidación y termina después no guarda su resultado (contador de
 * generación), y las lecturas simultáneas del mismo usuario comparten una sola consulta.
 *
 * @param opciones - Vida máxima, tope de entradas y reloj.
 * @returns La caché, vacía.
 */
export function createPermissionCache<T>(opciones: OpcionesCachePermisos = {}): CachePermisos<T> {
    const vidaMaximaMs = opciones.vidaMaximaMs ?? VIDA_MAXIMA_PERMISOS_MS;
    const maxEntradas = opciones.maxEntradas ?? MAX_ENTRADAS_PERMISOS;
    // Se lee `Date.now` en cada llamada (no se guarda la función) para que `vi.setSystemTime` de las pruebas la alcance
    /**
     * Lee el reloj: el de las opciones o, por defecto, la hora actual en milisegundos.
     *
     * @returns Los milisegundos de una época fija.
     */
    const ahora = opciones.ahora ?? (() => Date.now());
    const entradas = new Map<number, Entrada<T>>();
    const cargas = new Map<number, Promise<T>>();
    let generacion = 0;

    /**
     * Guarda una entrada, descartando la más antigua si ya se alcanzó el tope.
     *
     * @param usuarioId - Id del usuario.
     * @param entrada - Valor, rol y momento en que se empezó a leer.
     */
    function store(usuarioId: number, entrada: Entrada<T>): void {
        entradas.delete(usuarioId); // reinsertar la deja como la más reciente
        if (entradas.size >= maxEntradas) {
            const masAntigua = entradas.keys().next();
            if (!masAntigua.done) {
                entradas.delete(masAntigua.value);
            }
        }
        entradas.set(usuarioId, entrada);
    }

    /**
     * Implementa `CachePermisos.get`: acierto de la caché, consulta en vuelo compartida o carga nueva.
     *
     * @param usuarioId - Id del usuario.
     * @param cargar - Consulta el valor a la fuente.
     * @returns El valor del usuario.
     * @throws Lo que lance `cargar`.
     */
    async function get(usuarioId: number, cargar: () => Promise<ValorCargado<T>>): Promise<T> {
        const inicio = ahora();
        const entrada = entradas.get(usuarioId);
        if (entrada) {
            const edad = inicio - entrada.leidoEn;
            // Una edad negativa (el reloj retrocedió) no se fía: se vuelve a consultar
            if (edad >= 0 && edad < vidaMaximaMs) {
                return entrada.valor;
            }
            entradas.delete(usuarioId);
        }

        const enVuelo = cargas.get(usuarioId);
        if (enVuelo) {
            return enVuelo;
        }

        const generacionInicial = generacion;
        /**
         * Consulta el valor a la fuente y lo guarda si ninguna invalidación ocurrió mientras tanto y el usuario
         * tiene un rol (un usuario sin rol no se guarda).
         *
         * @returns El valor cargado.
         * @throws Lo que lance `cargar`: un fallo no se guarda.
         */
        const cargarYGuardar = async (): Promise<T> => {
            const { valor, rolId } = await cargar();
            if (rolId !== null && generacion === generacionInicial) {
                store(usuarioId, { rolId, valor, leidoEn: inicio });
            }
            return valor;
        };
        const carga = cargarYGuardar();
        cargas.set(usuarioId, carga);
        try {
            return await carga;
        } finally {
            if (cargas.get(usuarioId) === carga) {
                cargas.delete(usuarioId);
            }
        }
    }

    return {
        get,
        /**
         * Descarta lo guardado de un usuario y cancela su consulta en vuelo.
         *
         * @param usuarioId - Id del usuario.
         */
        invalidateUser(usuarioId) {
            generacion += 1;
            entradas.delete(usuarioId);
            cargas.delete(usuarioId);
        },
        /**
         * Descarta lo guardado de todos los usuarios que tienen un rol y las consultas en vuelo.
         *
         * @param rolId - Id del rol.
         */
        invalidateRole(rolId) {
            generacion += 1;
            for (const [usuarioId, entrada] of entradas) {
                if (entrada.rolId === rolId) {
                    entradas.delete(usuarioId);
                }
            }
            cargas.clear();
        },
        /** Descarta todo lo guardado y todas las consultas en vuelo. */
        invalidateAll() {
            generacion += 1;
            entradas.clear();
            cargas.clear();
        },
        /**
         * Cuenta las entradas guardadas.
         *
         * @returns Cuántos usuarios hay en la caché.
         */
        size: () => entradas.size,
    };
}
