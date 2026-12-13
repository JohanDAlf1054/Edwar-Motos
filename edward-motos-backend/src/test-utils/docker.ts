import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

/** Prefijo de los contenedores que crean las pruebas: permite reconocerlos y borrar uno huérfano. */
export const PREFIJO_CONTENEDOR_TEMPORAL = 'edwar-prueba-';

/** Nombres fijos de los contenedores de `infra/docker-compose.yml`. */
export const CONTENEDOR_POSTGRES = 'edwar-motos-postgres';
export const CONTENEDOR_MONGO = 'edwar-motos-mongo';

/** Resultado de un comando de `docker`. */
export interface DockerResult {
    /** Código de salida; `-1` si el proceso terminó por una señal. */
    code: number;
    stdout: string;
    stderr: string;
}

/** Opciones de `runDocker`. */
export interface RunDockerOptions {
    /** Texto o bytes que se envían a la entrada estándar del comando. */
    input?: string | Buffer;
    /** Si es `false`, un código distinto de 0 no lanza error. Por defecto `true`. */
    check?: boolean;
    /** Milisegundos antes de cortar el comando. Por defecto 120 000. */
    timeoutMs?: number;
}

/** Error de un comando de `docker` que terminó con un código distinto de 0. */
export class DockerCommandError extends Error {
    constructor(
        readonly args: string[],
        readonly result: DockerResult,
    ) {
        super(`docker ${args.join(' ')} terminó con código ${result.code}: ${result.stderr.trim() || result.stdout.trim()}`);
        this.name = 'DockerCommandError';
    }
}

/**
 * Ejecuta `docker` sin shell, para que ningún argumento se interprete (comillas, `$`, rutas de
 * Windows) y la salida llegue tal cual.
 *
 * @param args - Argumentos de `docker` (por ejemplo `['exec', 'contenedor', 'ls']`).
 * @param opciones - Entrada estándar, comprobación del código de salida y tiempo límite.
 * @returns El código de salida y la salida estándar y de error, como texto UTF-8.
 * @throws Si `docker` no se puede lanzar (no está instalado), si el comando tarda más del tiempo
 * límite o, con `check` activo, si termina con un código distinto de 0 (`DockerCommandError`).
 */
export async function runDocker(args: string[], opciones: RunDockerOptions = {}): Promise<DockerResult> {
    const { input, check = true, timeoutMs = 120_000 } = opciones;

    const resultado = await new Promise<DockerResult>((resolve, reject) => {
        const proceso = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
        const salida: Buffer[] = [];
        const error: Buffer[] = [];
        let vencido = false;

        const temporizador = setTimeout(() => {
            vencido = true;
            proceso.kill();
        }, timeoutMs);

        proceso.stdout.on('data', (trozo: Buffer) => salida.push(trozo));
        proceso.stderr.on('data', (trozo: Buffer) => error.push(trozo));
        proceso.on('error', (causa) => {
            clearTimeout(temporizador);
            reject(new Error(`No se pudo ejecutar docker: ${causa.message}. ¿Docker está instalado y encendido?`));
        });
        proceso.on('close', (code) => {
            clearTimeout(temporizador);
            if (vencido) {
                reject(new Error(`docker ${args.join(' ')} no terminó en ${timeoutMs} ms`));
                return;
            }
            resolve({
                code: code ?? -1,
                stdout: Buffer.concat(salida).toString('utf8'),
                stderr: Buffer.concat(error).toString('utf8'),
            });
        });

        // Si el comando termina antes de leer la entrada, el cierre de la tubería no es un error
        proceso.stdin.on('error', () => undefined);
        proceso.stdin.end(input);
    });

    if (check && resultado.code !== 0) {
        throw new DockerCommandError(args, resultado);
    }
    return resultado;
}

/** Opciones de `execInContainer`. */
export interface ExecInContainerOptions extends RunDockerOptions {
    /** Variables de entorno que se definen solo para este comando. */
    env?: Record<string, string>;
    /** Usuario con el que se ejecuta (`docker exec --user`); por defecto, el del contenedor (root). */
    user?: string;
}

/**
 * Ejecuta un comando dentro de un contenedor en marcha (`docker exec`).
 *
 * @param contenedor - Nombre del contenedor.
 * @param comando - El programa y sus argumentos, sin shell (por ejemplo `['bash', '/tmp/x.sh']`).
 * @param opciones - Variables de entorno, usuario, entrada estándar, comprobación del código y tiempo límite.
 * @returns El código de salida y la salida estándar y de error del comando.
 * @throws Lo mismo que `runDocker`; también si el contenedor no existe o no está en marcha.
 */
export async function execInContainer(
    contenedor: string,
    comando: string[],
    opciones: ExecInContainerOptions = {},
): Promise<DockerResult> {
    const { env = {}, user, ...resto } = opciones;
    const variables = Object.entries(env).flatMap(([nombre, valor]) => ['-e', `${nombre}=${valor}`]);
    const entrada = resto.input === undefined ? [] : ['-i'];
    const usuario = user === undefined ? [] : ['--user', user];
    return runDocker(['exec', ...entrada, ...usuario, ...variables, contenedor, ...comando], resto);
}

/**
 * Copia un archivo o una carpeta del equipo a un contenedor (`docker cp`).
 *
 * @param origen - Ruta en el equipo. Si es una carpeta con `/.` al final, se copia su contenido.
 * @param contenedor - Nombre del contenedor.
 * @param destino - Ruta dentro del contenedor.
 * @returns Una promesa que se resuelve al terminar la copia.
 * @throws Si el origen no existe, el contenedor no existe o `docker` falla.
 */
export async function copyToContainer(origen: string, contenedor: string, destino: string): Promise<void> {
    await runDocker(['cp', origen, `${contenedor}:${destino}`]);
}

/**
 * Copia un archivo de un contenedor al equipo (`docker cp`).
 *
 * @param contenedor - Nombre del contenedor.
 * @param origen - Ruta dentro del contenedor.
 * @param destino - Ruta en el equipo.
 * @returns Una promesa que se resuelve al terminar la copia.
 * @throws Si el origen no existe en el contenedor, el contenedor no existe o `docker` falla.
 */
export async function copyFromContainer(contenedor: string, origen: string, destino: string): Promise<void> {
    await runDocker(['cp', `${contenedor}:${origen}`, destino]);
}

/** MongoDB temporal que levanta `startTemporaryMongo`. */
export interface TemporaryMongo {
    /** Nombre del contenedor, para `execInContainer`. */
    contenedor: string;
    /** Puerto de `127.0.0.1` del equipo donde Docker publicó el 27017 del contenedor. */
    puerto: number;
}

/**
 * Levanta un MongoDB 7 propio, desechable, como replica set de un nodo (igual que el de
 * `infra/docker-compose.yml`) y espera a que acepte escrituras. Desde dentro del contenedor se usa
 * con `execInContainer` y la URI `mongodb://localhost:27017/?replicaSet=rs0`; desde el equipo, con
 * `mongodb://127.0.0.1:<puerto>/?directConnection=true` (el miembro del replica set se anuncia
 * como `localhost:27017`, así que sin `directConnection` el driver no lo alcanza). Quien lo crea
 * debe borrarlo con `stopTemporaryMongo`, también si la prueba falla.
 *
 * @returns El contenedor listo para usarse.
 * @throws Si el contenedor no arranca o el replica set no queda como primario en 60 segundos; en
 * ese caso el contenedor se borra antes de lanzar el error.
 */
export async function startTemporaryMongo(): Promise<TemporaryMongo> {
    const contenedor = `${PREFIJO_CONTENEDOR_TEMPORAL}mongo-${randomUUID().slice(0, 8)}`;
    await runDocker([
        'run', '-d', '--name', contenedor, '-p', '127.0.0.1::27017',
        'mongo:7', '--replSet', 'rs0', '--bind_ip_all',
    ]);

    try {
        const iniciar =
            "try { rs.status().ok } catch (e) { rs.initiate({_id:'rs0',members:[{_id:0,host:'localhost:27017'}]}).ok }";
        const limite = Date.now() + 60_000;
        for (;;) {
            const intento = await execInContainer(contenedor, ['mongosh', '--quiet', '--eval', iniciar], { check: false });
            if (intento.code === 0) {
                const primario = await execInContainer(
                    contenedor,
                    ['mongosh', '--quiet', '--eval', 'db.hello().isWritablePrimary'],
                    { check: false },
                );
                if (primario.code === 0 && primario.stdout.trim() === 'true') {
                    const publicado = await runDocker(['port', contenedor, '27017/tcp']);
                    const puerto = Number(/:(\d+)\s*$/m.exec(publicado.stdout)?.[1]);
                    if (!Number.isInteger(puerto)) throw new Error(`No se pudo leer el puerto de ${contenedor}: ${publicado.stdout}`);
                    return { contenedor, puerto };
                }
            }
            if (Date.now() > limite) {
                throw new Error(`El MongoDB temporal ${contenedor} no quedó como primario en 60 s`);
            }
            await new Promise((resolve) => setTimeout(resolve, 1000));
        }
    } catch (error) {
        await stopTemporaryMongo({ contenedor, puerto: 0 });
        throw error;
    }
}

/**
 * Borra el MongoDB temporal y sus datos. No hace nada si ya no existe.
 *
 * @param mongo - El contenedor que devolvió `startTemporaryMongo`.
 * @returns Una promesa que se resuelve al terminar.
 * @throws Si el nombre no lleva el prefijo de los contenedores temporales (para no borrar otro,
 * como los del Compose).
 */
export async function stopTemporaryMongo(mongo: TemporaryMongo): Promise<void> {
    if (!mongo.contenedor.startsWith(PREFIJO_CONTENEDOR_TEMPORAL)) {
        throw new Error(`«${mongo.contenedor}» no es un contenedor temporal de pruebas: no se borra.`);
    }
    await runDocker(['rm', '-f', '-v', mongo.contenedor], { check: false });
}
