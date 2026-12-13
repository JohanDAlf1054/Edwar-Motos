// Utilidades de los listados paginados (RNF19, HT-19). Un repositorio pide la página y la cuenta con el mismo
// filtro, porque la búsqueda y los filtros se aplican antes de paginar:
//
//   const [registros, total] = await Promise.all([
//       prisma.marcaMotocicleta.findMany({ where, orderBy: createNewestFirstOrder(), ...getPageWindow(consulta) }),
//       prisma.marcaMotocicleta.count({ where }),
//   ]);
//   return buildPage(registros, total, consulta);
import type { PaginaListado, PaginaSolicitada } from '@edwar-motos/shared';

/**
 * Calcula la ventana de una página para una consulta con desplazamiento.
 *
 * @param solicitud - Página (desde 1) y tamaño, ya validados con `createListQuerySchema`.
 * @returns `skip`, los registros que se saltan, y `take`, los que se leen.
 */
export function getPageWindow({ pagina, tamano }: PaginaSolicitada): { skip: number; take: number } {
    return { skip: (pagina - 1) * tamano, take: tamano };
}

/**
 * Arma la respuesta de un listado. Una página posterior a la última no es un error: llega vacía, con el total
 * real, para que quien consulta pueda recalcular.
 *
 * @param registros - Registros de la página pedida.
 * @param total - Registros que cumplen la búsqueda y los filtros, en todas las páginas.
 * @param solicitud - Página y tamaño con los que se consultó.
 * @returns La respuesta `{ registros, total, pagina, tamano }`, sin más datos de la consulta recibida.
 */
export function buildPage<Registro>(
    registros: Registro[],
    total: number,
    { pagina, tamano }: PaginaSolicitada,
): PaginaListado<Registro> {
    return { registros, total, pagina, tamano };
}

/**
 * Crea el orden por defecto de un listado de PostgreSQL: lo más reciente primero y, ante fechas iguales, el id
 * mayor primero. Sin ese desempate, un registro puede repetirse o perderse entre páginas (las filas que se
 * insertan juntas, como las marcas de la semilla, tienen la misma `fechaCreacion`). Los listados de MongoDB
 * ordenan por su campo de fecha y `_id`.
 *
 * @returns Un `orderBy` de Prisma nuevo en cada llamada, para que nadie lo altere para los demás.
 */
export function createNewestFirstOrder(): [{ fechaCreacion: 'desc' }, { id: 'desc' }] {
    return [{ fechaCreacion: 'desc' }, { id: 'desc' }];
}
