import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Con varias suites de docker a la vez, un `docker exec` puede tardar más que los 5 s por defecto
vi.setConfig({ testTimeout: 60_000 });
import {
    CONTENEDOR_MONGO,
    CONTENEDOR_POSTGRES,
    copyFromContainer,
    copyToContainer,
    DockerCommandError,
    execInContainer,
    runDocker,
    startTemporaryMongo,
    stopTemporaryMongo,
} from '../docker.js';

// Levantar un MongoDB con replica set tarda más que los 5 s por defecto de Vitest
const TIEMPO_MONGO_TEMPORAL = 120_000;

const carpetas: string[] = [];

/**
 * Crea una carpeta temporal en el equipo que `afterEach` borra.
 *
 * @returns La ruta de la carpeta.
 */
async function createTempFolder(): Promise<string> {
    const carpeta = await mkdtemp(join(tmpdir(), 'docker-prueba-'));
    carpetas.push(carpeta);
    return carpeta;
}

afterEach(async () => {
    await Promise.all(carpetas.splice(0).map((carpeta) => rm(carpeta, { recursive: true, force: true })));
});

describe('runDocker', () => {
    it('devuelve el código y la salida de un comando que termina bien', async () => {
        const resultado = await runDocker(['version', '--format', '{{.Client.Version}}']);

        expect(resultado.code).toBe(0);
        expect(resultado.stdout.trim()).not.toBe('');
    });

    it('lanza DockerCommandError con el mensaje de docker si el código no es 0', async () => {
        const error = await runDocker(['inspect', 'no-existe-este-contenedor']).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(DockerCommandError);
        expect((error as DockerCommandError).result.code).not.toBe(0);
        expect((error as DockerCommandError).message).toContain('no-existe-este-contenedor');
    });

    it('con check en false devuelve el código distinto de 0 sin lanzar', async () => {
        const resultado = await runDocker(['inspect', 'no-existe-este-contenedor'], { check: false });

        expect(resultado.code).not.toBe(0);
        expect(resultado.stderr).not.toBe('');
    });

    it('corta un comando que supera el tiempo límite', async () => {
        await expect(
            runDocker(['exec', CONTENEDOR_POSTGRES, 'sleep', '10'], { timeoutMs: 300 }),
        ).rejects.toThrow('no terminó en 300 ms');
    });
});

describe('execInContainer', () => {
    it('ejecuta un comando en el contenedor y devuelve su salida', async () => {
        const resultado = await execInContainer(CONTENEDOR_POSTGRES, ['echo', 'hola ñandú']);

        expect(resultado).toMatchObject({ code: 0, stdout: 'hola ñandú\n' });
    });

    it('pasa las variables de entorno y la entrada estándar sin interpretarlas', async () => {
        const resultado = await execInContainer(CONTENEDOR_POSTGRES, ['bash', '-c', 'echo "$VALOR"; cat'], {
            env: { VALOR: 'a b $HOME `x`' },
            input: 'desde stdin',
        });

        expect(resultado.stdout).toBe('a b $HOME `x`\ndesde stdin');
    });

    it('ejecuta el comando con el usuario indicado', async () => {
        const raiz = await execInContainer(CONTENEDOR_POSTGRES, ['id', '-un']);
        const otro = await execInContainer(CONTENEDOR_POSTGRES, ['id', '-un'], { user: 'postgres' });

        expect(raiz.stdout.trim()).toBe('root');
        expect(otro.stdout.trim()).toBe('postgres');
    });

    it('devuelve el código de un comando que falla cuando check es false', async () => {
        const resultado = await execInContainer(CONTENEDOR_POSTGRES, ['bash', '-c', 'echo error >&2; exit 7'], {
            check: false,
        });

        expect(resultado).toMatchObject({ code: 7, stderr: 'error\n' });
    });

    it('lanza un error claro si el comando falla', async () => {
        await expect(execInContainer(CONTENEDOR_POSTGRES, ['bash', '-c', 'exit 3'])).rejects.toBeInstanceOf(
            DockerCommandError,
        );
    });

    it('lanza un error si el contenedor no existe', async () => {
        await expect(execInContainer('edwar-no-existe', ['true'])).rejects.toThrow('edwar-no-existe');
    });
});

describe('copyToContainer y copyFromContainer', () => {
    it('copia un archivo al contenedor y de vuelta sin alterarlo', async () => {
        const carpeta = await createTempFolder();
        const origen = join(carpeta, 'origen.txt');
        const bytes = Buffer.from([0, 1, 2, 255, 254, 10, 13, 195, 177]);
        await writeFile(origen, bytes);

        await copyToContainer(origen, CONTENEDOR_POSTGRES, '/tmp/prueba-docker.bin');
        try {
            const destino = join(carpeta, 'destino.bin');
            await copyFromContainer(CONTENEDOR_POSTGRES, '/tmp/prueba-docker.bin', destino);

            expect(await readFile(destino)).toEqual(bytes);
        } finally {
            await execInContainer(CONTENEDOR_POSTGRES, ['rm', '-f', '/tmp/prueba-docker.bin']);
        }
    });

    it('lanza un error si el origen no existe en el equipo', async () => {
        const carpeta = await createTempFolder();

        await expect(copyToContainer(join(carpeta, 'no-existe'), CONTENEDOR_POSTGRES, '/tmp/x')).rejects.toThrow();
    });

    it('lanza un error si el archivo no existe en el contenedor', async () => {
        const carpeta = await createTempFolder();

        await expect(
            copyFromContainer(CONTENEDOR_POSTGRES, '/tmp/no-existe-nunca', join(carpeta, 'x')),
        ).rejects.toThrow();
    });
});

describe('startTemporaryMongo y stopTemporaryMongo', () => {
    it(
        'levanta un MongoDB propio, escribible, distinto del de Compose, y lo borra',
        async () => {
            const mongo = await startTemporaryMongo();
            try {
                expect(mongo.contenedor).not.toBe(CONTENEDOR_MONGO);
                expect(mongo.puerto).toBeGreaterThan(1023);

                const escritura = await execInContainer(mongo.contenedor, [
                    'mongosh',
                    '--quiet',
                    '--eval',
                    "db.getSiblingDB('prueba').cosas.insertOne({ a: 1 }).acknowledged",
                ]);
                expect(escritura.stdout.trim()).toBe('true');
            } finally {
                await stopTemporaryMongo(mongo);
            }

            const existe = await runDocker(['inspect', mongo.contenedor], { check: false });
            expect(existe.code).not.toBe(0);
        },
        TIEMPO_MONGO_TEMPORAL,
    );

    it('lo borra aunque lo que se hace con él falle', async () => {
        const mongo = await startTemporaryMongo();
        const falla = async (): Promise<void> => {
            try {
                await execInContainer(mongo.contenedor, ['bash', '-c', 'exit 1']);
            } finally {
                await stopTemporaryMongo(mongo);
            }
        };

        await expect(falla()).rejects.toBeInstanceOf(DockerCommandError);
        expect((await runDocker(['inspect', mongo.contenedor], { check: false })).code).not.toBe(0);
    }, TIEMPO_MONGO_TEMPORAL);

    it('no hace nada si el contenedor ya no existe', async () => {
        await expect(stopTemporaryMongo({ contenedor: 'edwar-prueba-mongo-inexistente', puerto: 0 })).resolves.toBeUndefined();
    });

    it('se niega a borrar un contenedor que no es temporal', async () => {
        await expect(stopTemporaryMongo({ contenedor: CONTENEDOR_MONGO, puerto: 27017 })).rejects.toThrow('no es un contenedor temporal');

        // y el contenedor del Compose sigue en marcha
        const estado = await runDocker(['inspect', '--format', '{{.State.Running}}', CONTENEDOR_MONGO]);
        expect(estado.stdout.trim()).toBe('true');
    });
});
