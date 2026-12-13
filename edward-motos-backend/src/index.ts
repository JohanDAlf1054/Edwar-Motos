import { createApp } from './app.js';
import { env } from './config/env.js';
import { connectMongo, disconnectMongo } from './db/mongo.js';
import { disconnectPrisma } from './db/prisma.js';
// Los modelos se importan antes de conectar para que connectMongo cree sus índices
import './modules/bitacora/index.js';
import './modules/ordenes-servicio/contador.model.js';
import './modules/ordenes-servicio/orden-servicio.model.js';
import { createShutdown } from './shutdown.js';

await connectMongo();

const app = createApp();

const server = app.listen(env.PORT, () => {
    console.log(`API escuchando en http://localhost:${env.PORT}`);
});

const shutdown = createShutdown({
    server,
    closers: { postgresql: disconnectPrisma, mongodb: disconnectMongo },
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
