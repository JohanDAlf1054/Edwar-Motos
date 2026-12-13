import { normalizeSearchText } from '@edwar-motos/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMigratedTestDatabase, dropPostgresTestDatabase } from '../../test-utils/postgres.js';

/** Textos en español con los que se comparan las dos normalizaciones. */
const TEXTOS = [
    'Recepción Técnica',
    'ÁÉÍÓÚ ÜÑ',
    'áéíóúüñ',
    'Pingüino',
    'Ñandú',
    'CAMBIO DE ACEITE',
    'Revisión de frenos y llantas',
    'OS-2026-0012',
    'Ana María Pérez 1.023.456',
    '  espacios   dobles  ',
    'ya normalizado',
    'Çedilla Ångström',
    '',
];

let url: string;
let cliente: Client;

beforeAll(async () => {
    url = await createMigratedTestDatabase();
    cliente = new Client({ connectionString: url });
    await cliente.connect();
});

afterAll(async () => {
    await cliente.end();
    await dropPostgresTestDatabase(url);
});

describe('normalizeSearchText frente a f_normalizar de PostgreSQL', () => {
    it.each(TEXTOS)('da el mismo resultado para «%s»', async (texto) => {
        const { rows } = await cliente.query<{ normalizado: string }>('SELECT f_normalizar($1::text) AS normalizado', [texto]);

        expect(normalizeSearchText(texto)).toBe(rows[0]?.normalizado);
    });
});
