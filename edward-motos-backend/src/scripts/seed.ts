// Datos iniciales: pnpm --filter edward-motos-backend exec prisma db seed
import { env } from '../config/env.js';
import { disconnectPrisma, prisma } from '../db/prisma.js';
import { describeError, runSeed } from '../seed/seed.js';

try {
    await runSeed(prisma, { administrador: env, esProduccion: env.NODE_ENV === 'production' });
} catch (error) {
    console.error('Falló la carga de datos iniciales:', describeError(error));
    process.exitCode = 1;
} finally {
    await disconnectPrisma();
}
