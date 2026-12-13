import type { EstadoServicio, HealthReport } from '@edwar-motos/shared';

/**
 * Una comprobación por servicio: se resuelve si responde y se rechaza si no. Los servicios son los
 * del informe `HealthReport`, cuyo esquema define `@edwar-motos/shared` y valida la web.
 */
export type HealthChecks = Record<keyof HealthReport['servicios'], () => Promise<void>>;

/**
 * Ejecuta la comprobación de un servicio con un tiempo límite. El detalle de un fallo se
 * escribe en el registro del servidor y no se devuelve.
 *
 * @param nombre - Nombre del servicio, para el registro.
 * @param check - Comprobación del servicio.
 * @param timeoutMs - Milisegundos que se espera la respuesta.
 * @returns `ok` si la comprobación se resuelve a tiempo; `error` si falla o tarda más.
 */
async function checkService(nombre: string, check: () => Promise<void>, timeoutMs: number): Promise<EstadoServicio> {
    let temporizador: NodeJS.Timeout | undefined;
    const limite = new Promise<never>((_resolve, reject) => {
        temporizador = setTimeout(() => reject(new Error(`Sin respuesta en ${timeoutMs} ms`)), timeoutMs);
    });

    try {
        await Promise.race([check(), limite]);
        return 'ok';
    } catch (error) {
        console.error(`Comprobación de salud fallida: ${nombre}`, error);
        return 'error';
    } finally {
        clearTimeout(temporizador);
    }
}

/**
 * Comprueba en paralelo PostgreSQL y MongoDB. Nunca se rechaza: un fallo queda en el informe.
 *
 * @param checks - Comprobación de cada servicio.
 * @param timeoutMs - Milisegundos que se espera cada comprobación; 3000 por defecto.
 * @returns El estado de cada servicio y el general, que es `ok` solo si ambos lo son.
 */
export async function checkHealth(checks: HealthChecks, timeoutMs = 3000): Promise<HealthReport> {
    const [postgresql, mongodb] = await Promise.all([
        checkService('postgresql', checks.postgresql, timeoutMs),
        checkService('mongodb', checks.mongodb, timeoutMs),
    ]);

    return {
        estado: postgresql === 'ok' && mongodb === 'ok' ? 'ok' : 'error',
        servicios: { postgresql, mongodb },
    };
}
