// Datos de demostración de la versión preliminar: técnicos, procedimientos, clientes, vehículos y órdenes,
// tomados del prototipo de Claude Design. Se ejecuta después de la semilla base:
//   DEMO_CONTRASENA='Taller2026!' pnpm --filter edward-motos-backend seed:demo
// La contraseña se aplica a los técnicos y al Administrador inicial, que quedan sin cambio obligatorio.
import { contrasenaNuevaSchema } from '@edwar-motos/shared';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { prisma } from '../db/prisma.js';
import { bigintToNumber } from '../db/bigint.js';
import { hashPassword } from '../modules/usuarios/index.js';
import {
    cancelOrder,
    changeOrderStatus,
    changeOrderValues,
    changeProcedureStatus,
    createOrder,
    setLaborCost,
} from '../modules/ordenes-servicio/orden.service.js';

const PROCEDIMIENTOS = [
    'Cambio de aceite', 'Revisión de frenos', 'Sincronización', 'Cambio de kit de arrastre',
    'Revisión eléctrica', 'Mantenimiento general', 'Cambio de llantas', 'Revisión de suspensión',
];

const TECNICOS = [
    { nombre: 'Andrés Pérez', identificacion: '1057111222', correo: 'andres.perez@edwarmotos.test' },
    { nombre: 'Jhon Fredy Castro', identificacion: '1057333444', correo: 'jhon.castro@edwarmotos.test' },
];

const CLIENTES: [string, string, string, string | null][] = [
    ['Martha Lucía Becerra', '46378215', '3108842211', null],
    ['Luisa Fernanda Gómez', '1057593204', '3204458812', '3112706634'],
    ['Jorge Iván Ríos', '74361190', '3157720093', '3006618822'],
    ['Diana Marcela Suárez', '1057612345', '3013345566', null],
    ['Édgar Niño Pérez', '9532176', '3125549087', null],
    ['Paola Andrea Vargas', '1052387765', '3186672301', null],
    ['Fabián Camargo', '74372288', '3142219980', '3203344556'],
    ['Sandra Milena Pinzón', '46387654', '3209981234', null],
    ['Wilson Barrera', '9541123', '3115567789', null],
    ['Carlos Rodríguez', '1052345678', '3101234567', '3017788990'],
    ['Carlos Andrés Mesa', '74382910', '3159081122', null],
    ['Héctor Fabio Mora', '1049876543', '3176654321', '3102233445'],
    ['Nubia Esperanza Cely', '23552190', '3005567812', null],
    ['Camilo Ernesto Torres', '1057889012', '3168890011', null],
];

// placa, marca, línea, modelo, cilindraje, índice del cliente
const VEHICULOS: [string, string, string, number, number, number][] = [
    ['HJK52F', 'Yamaha', 'XTZ 150', 2020, 150, 0], ['KJD45F', 'AKT', 'NKD 125', 2022, 125, 1],
    ['MNB78', 'Bajaj', 'Pulsar NS 200', 2019, 200, 2], ['QWE34G', 'Honda', 'CB 125F', 2023, 125, 3],
    ['TYU56H', 'Suzuki', 'GN 125', 2015, 125, 4], ['ZXC90', 'Yamaha', 'NMAX 155', 2021, 155, 5],
    ['LKJ23A', 'AKT', 'TT 200', 2018, 200, 6], ['HGF67K', 'Bajaj', 'Boxer CT 100', 2022, 100, 7],
    ['POI12B', 'Yamaha', 'FZ 2.0', 2017, 150, 8], ['DFG34E', 'Bajaj', 'Pulsar NS 160', 2023, 160, 9],
    ['ABC12D', 'Yamaha', 'FZ 2.0', 2021, 150, 9], ['RTY45C', 'Honda', 'XR 150L', 2022, 150, 10],
    ['BNM21', 'Suzuki', 'AX 100', 2012, 100, 11], ['XCV88E', 'TVS', 'Apache RTR 160', 2024, 160, 1],
    ['WER11', 'Victory', 'One', 2020, 125, 12],
];

/**
 * Carga los datos de demostración si todavía no hay clientes.
 *
 * @returns Una promesa que se resuelve al terminar.
 * @throws {Error} Si falta `DEMO_CONTRASENA` o no cumple las reglas de contraseña.
 */
async function seedDemoData(): Promise<void> {
    const contrasena = contrasenaNuevaSchema.parse(process.env.DEMO_CONTRASENA ?? '');
    const contrasenaHash = await hashPassword(contrasena);

    const tecnico = await prisma.rol.findFirstOrThrow({ where: { nombre: 'Técnico' } });
    await prisma.usuario.updateMany({
        where: { rol: { nombre: 'Administrador' } },
        data: { contrasenaHash, requiereCambioContrasena: false, contrasenaTemporalVence: null },
    });
    const tecnicoIds: number[] = [];
    for (const datos of TECNICOS) {
        const usuario = await prisma.usuario.upsert({
            where: { correo: datos.correo },
            create: { ...datos, contrasenaHash, rolId: tecnico.id, asignableComoTecnico: true, requiereCambioContrasena: false },
            update: { contrasenaHash, requiereCambioContrasena: false },
        });
        tecnicoIds.push(bigintToNumber(usuario.id));
    }

    for (const nombre of PROCEDIMIENTOS) {
        const nombreNormalizado = nombre.toLowerCase();
        await prisma.procedimiento.upsert({ where: { nombreNormalizado }, create: { nombre, nombreNormalizado }, update: {} });
    }

    if ((await prisma.cliente.count()) > 0) {
        console.log('Ya hay clientes: no se cargan clientes, vehículos ni órdenes de demostración.');
        return;
    }

    const clienteIds: number[] = [];
    for (const [nombre, identificacion, telefonoPrincipal, telefonoSecundario] of CLIENTES) {
        const cliente = await prisma.cliente.create({ data: { nombre, identificacion, telefonoPrincipal, telefonoSecundario } });
        clienteIds.push(bigintToNumber(cliente.id));
    }
    await prisma.cliente.update({ where: { id: BigInt(clienteIds[12] as number) }, data: { estado: 'INACTIVO' } });

    const marcas = new Map((await prisma.marcaMotocicleta.findMany()).map((marca) => [marca.nombre, marca.id]));
    const vehiculoIds: number[] = [];
    for (const [placa, marca, linea, modelo, cilindraje, cliente] of VEHICULOS) {
        const vehiculo = await prisma.vehiculo.create({
            data: { placa, marcaId: marcas.get(marca) as bigint, linea, modelo, cilindraje, clienteId: BigInt(clienteIds[cliente] as number) },
        });
        vehiculoIds.push(bigintToNumber(vehiculo.id));
    }

    const procedimientos = await prisma.procedimiento.findMany({ orderBy: { id: 'asc' } });
    const proc = (indice: number) => bigintToNumber((procedimientos[indice] as { id: bigint }).id);
    const admin = await prisma.usuario.findFirstOrThrow({ where: { rol: { nombre: 'Administrador' } } });
    const adminId = bigintToNumber(admin.id);

    // vehículo, técnico, procedimientos, kilometraje, abono, estado final
    const ORDENES: [number, number, number[], number, number | undefined, string][] = [
        [13, 0, [0, 1], 9800, undefined, 'FINALIZADA'],
        [2, 1, [6], 21300, undefined, 'CANCELADA'],
        [11, 0, [0, 5], 15400, undefined, 'FINALIZADA'],
        [9, 1, [0, 2, 4], 30100, 50000, 'EN_PROCESO'],
        [8, 1, [3], 41200, undefined, 'EN_PROCESO'],
        [7, 0, [0], 12000, undefined, 'RECIBIDA'],
        [6, 1, [1, 7], 27800, 50000, 'LISTA_PARA_ENTREGA'],
        [5, 0, [5], 8900, undefined, 'EN_PROCESO'],
        [4, 0, [0, 1], 33400, undefined, 'RECIBIDA'],
        [3, 1, [4], 5100, undefined, 'EN_PROCESO'],
        [2, 0, [0, 3, 1], 22100, 100000, 'LISTA_PARA_ENTREGA'],
        [1, 1, [0, 6], 18430, 50000, 'EN_PROCESO'],
        [0, 0, [5, 2, 4], 14250, undefined, 'RECIBIDA'],
    ];
    for (const [vehiculo, tec, procs, kilometraje, abonoInicial, estado] of ORDENES) {
        const vehiculoDb = VEHICULOS[vehiculo] as (typeof VEHICULOS)[number];
        const orden = await createOrder(
            {
                clienteId: clienteIds[vehiculoDb[5]] as number,
                vehiculoId: vehiculoIds[vehiculo] as number,
                tecnicoId: tecnicoIds[tec] as number,
                kilometraje,
                abonoInicial,
                procedimientoIds: procs.map(proc),
                otros: [],
            },
            adminId,
        );
        const numero = orden.numeroOrden;
        if (estado === 'RECIBIDA') continue;
        if (estado === 'CANCELADA') {
            await cancelOrder(numero, 'El cliente decidió no hacer la reparación.', adminId);
            continue;
        }
        await changeOrderStatus(numero, 'EN_PROCESO', tecnicoIds[tec] as number);
        await setLaborCost(numero, 60000);
        await changeOrderValues(numero, 'repuestosUtilizados', undefined, { nombre: 'Filtro de aceite', cantidad: 1, valorUnitario: 18000 });
        await changeOrderValues(numero, 'repuestosUtilizados', undefined, { nombre: 'Aceite 20W-50 (litro)', cantidad: 1, valorUnitario: 32000 });
        const terminar = estado !== 'EN_PROCESO';
        for (const procedimiento of orden.procedimientos) {
            await changeProcedureStatus(numero, procedimiento.id, terminar ? 'FINALIZADO' : 'EN_PROCESO', tecnicoIds[tec] as number);
            if (!terminar) break;
        }
        if (terminar) {
            await changeOrderStatus(numero, 'LISTA_PARA_ENTREGA', tecnicoIds[tec] as number);
        }
        if (estado === 'FINALIZADA') {
            await changeOrderStatus(numero, 'FINALIZADA', adminId);
        }
    }
    console.log(`Datos de demostración cargados: ${CLIENTES.length} clientes, ${VEHICULOS.length} vehículos y ${ORDENES.length} órdenes.`);
}

await connectMongo();
try {
    await seedDemoData();
} finally {
    await disconnectMongo();
    await prisma.$disconnect();
}
