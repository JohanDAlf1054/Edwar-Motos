import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import * as argon2 from 'argon2';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    assertTemporaryDatabaseName,
    createMigratedTestDatabase,
    dropPostgresTestDatabase,
} from '../../test-utils/postgres.js';
import { HASH_DE_RELLENO } from '../../test-utils/sesiones.js';
import {
    describeError,
    parseAdministratorData,
    runSeed,
    seedBrands,
    seedConfiguration,
    seedDefaultRoles,
    seedInitialAdmin,
    seedPermissions,
    type OpcionesSeed,
} from '../seed.js';

const ADMINISTRADOR = {
    ADMIN_NOMBRE: 'Ana Pérez',
    ADMIN_IDENTIFICACION: '1052345678',
    ADMIN_CORREO: 'Ana@Correo.com',
};
const OPCIONES: OpcionesSeed = { administrador: ADMINISTRADOR, esProduccion: false };

let url: string;
let prisma: typeof import('../../db/prisma.js').prisma;
let disconnectPrisma: typeof import('../../db/prisma.js').disconnectPrisma;

/**
 * Ejecuta la semilla completa y recoge sus mensajes en lugar de escribirlos en la consola.
 *
 * @param opciones - Opciones de la semilla.
 * @returns Los mensajes escritos.
 * @throws Lo que lance `runSeed`.
 */
async function runSeedCollectingMessages(opciones: OpcionesSeed = OPCIONES): Promise<string[]> {
    const mensajes: string[] = [];
    await runSeed(prisma, opciones, (mensaje) => mensajes.push(mensaje));
    return mensajes;
}

/**
 * Cuenta las filas de las tablas que llena la semilla.
 *
 * @returns La cantidad de filas de cada una.
 * @throws Si falla una consulta.
 */
async function countSeededRows() {
    return {
        permisos: await prisma.permiso.count(),
        roles: await prisma.rol.count(),
        asignaciones: await prisma.rolPermiso.count(),
        configuracion: await prisma.configuracionSistema.count(),
        marcas: await prisma.marcaMotocicleta.count(),
        usuarios: await prisma.usuario.count(),
    };
}

/**
 * Cuenta los permisos asignados a un rol.
 *
 * @param nombre - Nombre exacto del rol.
 * @returns La cantidad de permisos.
 * @throws Si falla la consulta.
 */
async function countRolePermissions(nombre: string): Promise<number> {
    return prisma.rolPermiso.count({ where: { rol: { nombre } } });
}

/**
 * Ejecuta una acción mientras una restricción temporal hace que PostgreSQL rechace ciertas filas,
 * y la quita al terminar. La tabla no debe tener ya filas que la incumplan.
 *
 * @param tabla - Tabla a la que se agrega la restricción.
 * @param condicion - Condición que deben cumplir las filas.
 * @param accion - Lo que se ejecuta con la restricción puesta.
 * @returns Una promesa que se resuelve al terminar.
 * @throws Si no se puede agregar o quitar la restricción, o si falla `accion`.
 */
async function runWithConstraint(tabla: string, condicion: string, accion: () => Promise<unknown>): Promise<void> {
    await prisma.$executeRawUnsafe(`ALTER TABLE ${tabla} ADD CONSTRAINT prueba_falla CHECK (${condicion})`);
    try {
        await accion();
    } finally {
        await prisma.$executeRawUnsafe(`ALTER TABLE ${tabla} DROP CONSTRAINT prueba_falla`);
    }
}

/**
 * Abre un intermediario TCP hacia PostgreSQL que tarda en abrir cada conexión, como un servidor
 * lento o lejano.
 *
 * @param destino - URL de la base real.
 * @param demora - Milisegundos que espera antes de conectar con ella.
 * @returns La URL de la base a través del intermediario y la función que lo cierra.
 * @throws Si no se puede abrir el puerto.
 */
async function startSlowProxy(destino: string, demora: number) {
    const real = new URL(destino);
    const sockets: Socket[] = [];
    const server = createServer((cliente) => {
        sockets.push(cliente);
        cliente.on('error', () => {});
        // Lo que el cliente envíe mientras tanto queda en espera hasta conectar la tubería
        setTimeout(() => {
            const servidor = connect(Number(real.port), real.hostname);
            sockets.push(servidor);
            servidor.on('error', () => cliente.destroy());
            cliente.pipe(servidor).pipe(cliente);
        }, demora);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const lenta = new URL(destino);
    lenta.hostname = '127.0.0.1';
    lenta.port = String((server.address() as AddressInfo).port);

    return {
        url: lenta.href,
        close: () => {
            sockets.forEach((socket) => socket.destroy());
            server.close();
        },
    };
}

const VACIA = { permisos: 0, roles: 0, asignaciones: 0, configuracion: 0, marcas: 0, usuarios: 0 };
const COMPLETA = { permisos: 34, roles: 2, asignaciones: 47, configuracion: 1, marcas: 18, usuarios: 1 };

describe('seed', () => {
    beforeAll(async () => {
        url = await createMigratedTestDatabase();
        // La instancia única de Prisma se importa ya apuntando a la base temporal
        vi.stubEnv('DATABASE_URL', url);
        vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/edwar');
        ({ prisma, disconnectPrisma } = await import('../../db/prisma.js'));
    }, 30_000);

    afterAll(async () => {
        await disconnectPrisma?.();
        if (url) {
            await dropPostgresTestDatabase(url);
        }
        vi.unstubAllEnvs();
    });

    beforeEach(async () => {
        // Antes de vaciar tablas se confirma a qué base está conectado Prisma de verdad
        const [base] = await prisma.$queryRaw<{ nombre: string }[]>`SELECT current_database()::text AS nombre`;
        assertTemporaryDatabaseName(base!.nombre);
        await prisma.$executeRawUnsafe(
            'TRUNCATE usuario, rol_permiso, rol, permiso, configuracion_sistema, marca_motocicleta CASCADE',
        );
    });

    describe('runSeed', () => {
        it('carga los permisos, los roles, la configuración, las marcas y el Administrador', async () => {
            const mensajes = await runSeedCollectingMessages();

            await expect(countSeededRows()).resolves.toEqual(COMPLETA);
            await expect(countRolePermissions('Administrador')).resolves.toBe(34);
            await expect(countRolePermissions('Técnico')).resolves.toBe(13);

            const roles = await prisma.rol.findMany({ orderBy: { nombre: 'asc' } });
            expect(roles.map((rol) => rol.esPredeterminado)).toEqual([true, true]);

            const configuracion = await prisma.configuracionSistema.findUniqueOrThrow({ where: { id: 1 } });
            expect(configuracion.tiempoInactividadMinutos).toBe(60);
            expect(configuracion.logotipoClave).toBeNull();

            const marcas = await prisma.marcaMotocicleta.findMany();
            expect(marcas.every((marca) => marca.estado === 'ACTIVO' && marca.logoClave === null)).toBe(true);
            expect(marcas.map((marca) => marca.nombreNormalizado)).toContain('royal enfield');

            expect(mensajes[0]).toContain('34 permisos, 2 roles, 47 asignaciones');
            expect(mensajes[1]).toBe('Administrador inicial creado: ana@correo.com');
        });

        it('deja el mismo resultado la segunda vez, sin generar otra contraseña', async () => {
            await runSeedCollectingMessages();
            const antes = await prisma.usuario.findFirstOrThrow();

            const mensajes = await runSeedCollectingMessages();

            await expect(countSeededRows()).resolves.toEqual(COMPLETA);
            const despues = await prisma.usuario.findFirstOrThrow();
            expect(despues.contrasenaHash).toBe(antes.contrasenaHash);
            expect(mensajes).toEqual([
                expect.stringContaining('0 permisos, 0 roles, 0 asignaciones de permisos, 0 fila'),
                'Ya existe un Administrador activo: no se creó otro.',
            ]);
        });

        it.each([
            ['los mismos datos', ADMINISTRADOR],
            [
                'datos distintos',
                { ADMIN_NOMBRE: 'Luis Rojas', ADMIN_IDENTIFICACION: '7123456', ADMIN_CORREO: 'luis@correo.com' },
            ],
        ])('dos ejecuciones simultáneas con %s dejan un solo Administrador', async (_caso, administrador) => {
            const resultados = await Promise.all([
                runSeedCollectingMessages(),
                runSeedCollectingMessages({ administrador, esProduccion: false }),
            ]);

            await expect(countSeededRows()).resolves.toEqual(COMPLETA);
            const sinCrear = resultados.filter((mensajes) =>
                mensajes.includes('Ya existe un Administrador activo: no se creó otro.'),
            );
            expect(sinCrear).toHaveLength(1);
        });

        it('dos ejecuciones simultáneas no chocan al crear los roles que falten', async () => {
            // Con los permisos ya cargados, su inserción no pone en fila a las dos ejecuciones
            await seedPermissions(prisma);

            await Promise.all([runSeedCollectingMessages(), runSeedCollectingMessages()]);

            await expect(countSeededRows()).resolves.toEqual(COMPLETA);
        });

        it('imprime una contraseña temporal que coincide con el hash guardado', async () => {
            const mensajes = await runSeedCollectingMessages();

            const contrasena = mensajes.at(-1)!.split(': ').at(-1)!;
            const usuario = await prisma.usuario.findFirstOrThrow();
            expect(contrasena).toHaveLength(10);
            await expect(argon2.verify(usuario.contrasenaHash, contrasena)).resolves.toBe(true);
        });

        it('guarda solo el hash de la contraseña temporal, en ninguna columna en texto plano (RNF03)', async () => {
            const mensajes = await runSeedCollectingMessages();

            const contrasena = mensajes.at(-1)!.split(': ').at(-1)!;
            const usuario = await prisma.usuario.findFirstOrThrow();
            expect(usuario.contrasenaHash).toMatch(/^\$argon2id\$/);
            expect(usuario.contrasenaHash).not.toContain(contrasena);
            expect(JSON.stringify(usuario, (_clave, valor) => (typeof valor === 'bigint' ? String(valor) : valor))).not.toContain(contrasena);
        });

        it('en producción no crea el Administrador y ningún mensaje trae una contraseña', async () => {
            const mensajes: string[] = [];

            await expect(
                runSeed(prisma, { administrador: ADMINISTRADOR, esProduccion: true }, (mensaje) => mensajes.push(mensaje)),
            ).rejects.toThrow('producción');

            await expect(prisma.usuario.count()).resolves.toBe(0);
            expect(mensajes.join(' | ')).not.toMatch(/contraseña temporal/i);
        });

        it('respeta los permisos cambiados del Técnico y completa los del Administrador (RF33)', async () => {
            await runSeedCollectingMessages();
            await prisma.rolPermiso.deleteMany({
                where: { permiso: { modulo: 'CLIENTES', accion: 'INACTIVAR' } },
            });

            await runSeedCollectingMessages();

            await expect(countRolePermissions('Técnico')).resolves.toBe(12);
            await expect(countRolePermissions('Administrador')).resolves.toBe(34);
        });

        it('repone los permisos del Técnico si el rol se quedó sin ninguno', async () => {
            await runSeedCollectingMessages();
            await prisma.rolPermiso.deleteMany({ where: { rol: { nombre: 'Técnico' } } });

            await runSeedCollectingMessages();

            await expect(countRolePermissions('Técnico')).resolves.toBe(13);
        });

        it('no pisa la configuración ni toca las marcas y los roles que ya existen', async () => {
            await prisma.configuracionSistema.create({ data: { tiempoInactividadMinutos: 90 } });
            await prisma.marcaMotocicleta.create({
                data: { nombre: 'HONDA', nombreNormalizado: 'honda', estado: 'INACTIVO' },
            });
            await prisma.rol.create({ data: { nombre: 'ADMINISTRADOR' } });

            await runSeedCollectingMessages();

            await expect(countSeededRows()).resolves.toEqual(COMPLETA);
            const configuracion = await prisma.configuracionSistema.findUniqueOrThrow({ where: { id: 1 } });
            expect(configuracion.tiempoInactividadMinutos).toBe(90);
            const honda = await prisma.marcaMotocicleta.findUniqueOrThrow({ where: { nombreNormalizado: 'honda' } });
            expect([honda.nombre, honda.estado]).toEqual(['HONDA', 'INACTIVO']);
            await expect(countRolePermissions('ADMINISTRADOR')).resolves.toBe(34);
        });

        it('asigna el rol Administrador aunque otro rol sea más antiguo', async () => {
            await prisma.rol.create({ data: { nombre: 'Auxiliar' } });

            await runSeedCollectingMessages();

            const usuario = await prisma.usuario.findFirstOrThrow({ include: { rol: true } });
            expect(usuario.rol.nombre).toBe('Administrador');
        });

        it('espera a una conexión que tarda más de 2 segundos en abrirse', async () => {
            const intermediario = await startSlowProxy(url, 3000);
            vi.resetModules();
            vi.stubEnv('DATABASE_URL', intermediario.url);
            const lento = await import('../../db/prisma.js');
            try {
                await expect(runSeed(lento.prisma, OPCIONES, () => {})).resolves.toBeUndefined();
                await expect(countSeededRows()).resolves.toEqual(COMPLETA);
            } finally {
                await lento.disconnectPrisma();
                intermediario.close();
                vi.stubEnv('DATABASE_URL', url);
            }
        }, 30_000);

        it('conserva los datos fijos si falla el Administrador', async () => {
            const opciones = { administrador: {}, esProduccion: false };

            await expect(runSeedCollectingMessages(opciones)).rejects.toThrow('ADMIN_CORREO falta definirla');

            await expect(countSeededRows()).resolves.toEqual({ ...COMPLETA, usuarios: 0 });
        });

        it('no deja datos a medias si falla la transacción de los datos fijos', async () => {
            // Las marcas son el último paso de la transacción: lo anterior ya estaba escrito
            await runWithConstraint('marca_motocicleta', "nombre <> 'Honda'", async () => {
                await expect(runSeedCollectingMessages()).rejects.toThrow('prueba_falla');
                await expect(countSeededRows()).resolves.toEqual(VACIA);
            });
        });
    });

    describe('fallos de escritura en los datos fijos', () => {
        it.each([
            ['seedPermissions', seedPermissions, 'permiso', "modulo <> 'BITACORA'"],
            ['seedDefaultRoles', seedDefaultRoles, 'rol', "nombre <> 'Técnico'"],
            ['seedConfiguration', seedConfiguration, 'configuracion_sistema', '"tiempoInactividadMinutos" <> 60'],
            ['seedBrands', seedBrands, 'marca_motocicleta', "nombre <> 'Honda'"],
        ])('%s propaga el rechazo de PostgreSQL', async (_nombre, seedStep, tabla, condicion) => {
            await runWithConstraint(tabla, condicion, async () => {
                await expect(seedStep(prisma)).rejects.toThrow('prueba_falla');
            });
        });
    });

    describe('seedInitialAdmin', () => {
        beforeEach(async () => {
            // Datos fijos sin Administrador: la falta de variables detiene la semilla en ese paso
            await expect(runSeedCollectingMessages({ administrador: {}, esProduccion: false })).rejects.toThrow();
        });

        it('crea un usuario activo que debe cambiar la contraseña antes de 30 minutos', async () => {
            const inicio = Date.now();

            const resultado = await seedInitialAdmin(prisma, OPCIONES);

            expect(resultado).toMatchObject({ creado: true, correo: 'ana@correo.com' });
            const usuario = await prisma.usuario.findFirstOrThrow({ include: { rol: true } });
            expect(usuario).toMatchObject({
                nombre: 'Ana Pérez',
                identificacion: '1052345678',
                correo: 'ana@correo.com',
                estado: 'ACTIVO',
                asignableComoTecnico: false,
                requiereCambioContrasena: true,
            });
            expect(usuario.rol.nombre).toBe('Administrador');
            const vence = usuario.contrasenaTemporalVence!.getTime();
            expect(vence).toBeGreaterThanOrEqual(inicio + 30 * 60_000);
            expect(vence).toBeLessThanOrEqual(Date.now() + 30 * 60_000);
        });

        it('crea el Administrador aunque haya un usuario activo con otro rol', async () => {
            const tecnico = await prisma.rol.findFirstOrThrow({ where: { nombre: 'Técnico' } });
            await prisma.usuario.create({
                data: {
                    nombre: 'Luis Rojas',
                    identificacion: '7123456',
                    correo: 'luis@correo.com',
                    contrasenaHash: HASH_DE_RELLENO,
                    rolId: tecnico.id,
                },
            });

            await expect(seedInitialAdmin(prisma, OPCIONES)).resolves.toMatchObject({ creado: true });
        });

        it('genera una contraseña distinta cada vez que crea el Administrador', async () => {
            const primero = await seedInitialAdmin(prisma, OPCIONES);
            await prisma.usuario.deleteMany();

            const segundo = await seedInitialAdmin(prisma, OPCIONES);

            expect(segundo).toMatchObject({ creado: true });
            expect(segundo).not.toEqual(primero); // solo puede cambiar la contraseña temporal
        });

        it('falla sin crear usuarios si no existe el rol Administrador', async () => {
            await prisma.rol.deleteMany(); // sus permisos se borran en cascada

            await expect(seedInitialAdmin(prisma, OPCIONES)).rejects.toMatchObject({ code: 'P2025' });

            await expect(prisma.usuario.count()).resolves.toBe(0);
        });

        it('propaga el rechazo de PostgreSQL al crear el usuario', async () => {
            await runWithConstraint('usuario', "identificacion <> '1052345678'", async () => {
                await expect(seedInitialAdmin(prisma, OPCIONES)).rejects.toThrow('prueba_falla');
            });
        });

        it('no crea nada en producción', async () => {
            await expect(seedInitialAdmin(prisma, { ...OPCIONES, esProduccion: true })).rejects.toThrow('producción');

            await expect(prisma.usuario.count()).resolves.toBe(0);
        });

        it('no hace nada si ya hay un Administrador activo, aun en producción y sin variables', async () => {
            await seedInitialAdmin(prisma, OPCIONES);

            const resultado = await seedInitialAdmin(prisma, { administrador: {}, esProduccion: true });

            expect(resultado).toEqual({ creado: false });
            await expect(prisma.usuario.count()).resolves.toBe(1);
        });

        it.each([
            ['la identificación', { ADMIN_CORREO: 'otro@correo.com' }, 'ADMIN_IDENTIFICACION'],
            ['el correo', { ADMIN_IDENTIFICACION: '999999' }, 'ADMIN_CORREO'],
        ])('falla sin modificar al usuario si %s ya es de un inactivo', async (_caso, cambio, campo) => {
            await seedInitialAdmin(prisma, OPCIONES);
            await prisma.usuario.updateMany({ data: { estado: 'INACTIVO' } });
            const opciones = { administrador: { ...ADMINISTRADOR, ...cambio }, esProduccion: false };

            await expect(seedInitialAdmin(prisma, opciones)).rejects.toThrow(`${campo} ya pertenece a otro usuario`);

            const usuarios = await prisma.usuario.findMany();
            expect(usuarios.map((usuario) => usuario.estado)).toEqual(['INACTIVO']);
        });

        it('crea otro Administrador si el anterior está inactivo y los datos son distintos', async () => {
            await seedInitialAdmin(prisma, OPCIONES);
            await prisma.usuario.updateMany({ data: { estado: 'INACTIVO' } });
            const administrador = {
                ADMIN_NOMBRE: 'Luis Rojas',
                ADMIN_IDENTIFICACION: '7123456',
                ADMIN_CORREO: 'luis@correo.com',
            };

            await expect(seedInitialAdmin(prisma, { administrador, esProduccion: false })).resolves.toMatchObject({
                creado: true,
            });

            await expect(prisma.usuario.count()).resolves.toBe(2);
        });
    });
});

describe('describeError', () => {
    it.each([
        ['un error con mensaje', new Error('falló la consulta'), 'falló la consulta'],
        [
            'un rechazo de conexión, que no trae mensaje propio',
            new AggregateError([new Error('connect ECONNREFUSED ::1:1'), new Error('connect ECONNREFUSED 127.0.0.1:1')]),
            'connect ECONNREFUSED ::1:1; connect ECONNREFUSED 127.0.0.1:1',
        ],
        ['un error sin mensaje con código', Object.assign(new Error(''), { code: 'ECONNRESET' }), 'ECONNRESET'],
        ['un error sin mensaje ni código', new AggregateError([]), 'AggregateError'],
        ['algo que no es un Error', 'se cayó', 'se cayó'],
    ])('describe %s', (_caso, error, esperado) => {
        expect(describeError(error)).toBe(esperado);
    });
});

describe('parseAdministratorData', () => {
    it('quita los espacios de los extremos y pasa el correo a minúsculas', () => {
        expect(
            parseAdministratorData({
                ADMIN_NOMBRE: '  Ana Pérez ',
                ADMIN_IDENTIFICACION: '1052345678',
                ADMIN_CORREO: ' ANA@Correo.COM ',
            }),
        ).toEqual({ nombre: 'Ana Pérez', identificacion: '1052345678', correo: 'ana@correo.com' });
    });

    it.each(['123456', '1234567890'])('acepta una identificación en el límite: %s', (identificacion) => {
        const datos = parseAdministratorData({ ...ADMINISTRADOR, ADMIN_IDENTIFICACION: identificacion });

        expect(datos.identificacion).toBe(identificacion);
    });

    it('acepta tildes y eñes en el nombre', () => {
        const datos = parseAdministratorData({ ...ADMINISTRADOR, ADMIN_NOMBRE: 'José Núñez Peña' });

        expect(datos.nombre).toBe('José Núñez Peña');
    });

    it('rechaza un nombre leído con otra codificación', () => {
        // Los bytes Latin-1 de «Pérez», leídos como UTF-8
        const nombre = Buffer.from('Ana Pérez', 'latin1').toString('utf8');

        expect(() => parseAdministratorData({ ...ADMINISTRADOR, ADMIN_NOMBRE: nombre })).toThrow(
            'ADMIN_NOMBRE tiene caracteres ilegibles: guarda el archivo .env en UTF-8',
        );
    });

    it('acepta un nombre de 120 caracteres', () => {
        const nombre = 'a'.repeat(120);

        expect(parseAdministratorData({ ...ADMINISTRADOR, ADMIN_NOMBRE: nombre }).nombre).toBe(nombre);
    });

    it('acepta un correo de 254 caracteres y rechaza uno de 255', () => {
        const dominio = '@correo.com';
        const enElLimite = `${'a'.repeat(254 - dominio.length)}${dominio}`;

        expect(parseAdministratorData({ ...ADMINISTRADOR, ADMIN_CORREO: enElLimite }).correo).toHaveLength(254);
        expect(() => parseAdministratorData({ ...ADMINISTRADOR, ADMIN_CORREO: `a${enElLimite}` })).toThrow(
            'ADMIN_CORREO admite hasta 254 caracteres',
        );
    });

    it('enumera todas las variables que faltan', () => {
        expect(() => parseAdministratorData({})).toThrow(
            'ADMIN_NOMBRE falta definirla; ADMIN_IDENTIFICACION falta definirla; ADMIN_CORREO falta definirla.',
        );
    });

    it.each([
        ['ADMIN_NOMBRE', '   '],
        ['ADMIN_NOMBRE', 'a'.repeat(121)],
        ['ADMIN_IDENTIFICACION', '12345'],
        ['ADMIN_IDENTIFICACION', '12345678901'],
        ['ADMIN_IDENTIFICACION', '1052.345.678'],
        ['ADMIN_CORREO', 'ana.correo.com'],
        ['ADMIN_CORREO', `${'a'.repeat(250)}@correo.com`],
    ])('rechaza un valor inválido en %s: «%s»', (variable, valor) => {
        expect(() => parseAdministratorData({ ...ADMINISTRADOR, [variable]: valor })).toThrow(variable);
    });
});
