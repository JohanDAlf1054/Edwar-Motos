// Prueba manual: pnpm --filter edward-motos-backend db:check-mongo
import mongoose from 'mongoose';
import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { verifyMongoTransaction } from '../db/transaction-check.js';

// Base aparte, para no tocar los datos de desarrollo
const BASE_DE_VERIFICACION = 'edwar_motos_verificacion';

try {
    await connectMongo({ dbName: BASE_DE_VERIFICACION, serverSelectionTimeoutMS: 5000 });
    await verifyMongoTransaction();
    await mongoose.connection.dropDatabase();
    console.log('Correcto: en rs0 la transacción confirmada persiste y la abortada se revierte.');
} catch (error) {
    console.error('Falló la verificación de transacciones de MongoDB:', error);
    process.exitCode = 1;
} finally {
    await disconnectMongo();
}
