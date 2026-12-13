import { model, Schema } from 'mongoose';

// Contadores de numeración de órdenes (uno por año)
const contadorSchema = new Schema({
    _id: { type: String, required: true }, // 'OS-2026'
    ultimo: { type: Number, required: true, default: 0 },
}, { collection: 'contadores', versionKey: false });

export const Contador = model('Contador', contadorSchema);
