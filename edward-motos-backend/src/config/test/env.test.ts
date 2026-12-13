import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Se genera en cada ejecución: así no queda en git ninguna clave de aspecto real que no sea «prueba-…»
const CLAVE_VALIDA = randomBytes(48).toString('base64url');
const URL_POSTGRES = 'postgresql://usuario:clave@localhost:5433/edwar';
const URL_MONGO = 'mongodb://localhost:27017/edwar';

/**
 * Importa `env.ts` desde cero, para que vuelva a validar `process.env` con los valores
 * que la prueba acaba de fijar.
 *
 * @returns El módulo `env.ts` recién evaluado.
 */
async function importFreshEnv() {
    vi.resetModules();
    return import('../env.js');
}

/**
 * Importa `env.ts` con `process.exit` y `console.error` simulados, para probar el arranque que falla.
 *
 * @returns El módulo, la simulación de `process.exit` y la de `console.error`.
 */
async function importFailingEnv() {
    const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const modulo = await importFreshEnv();
    return { modulo, salida, error };
}

/**
 * Devuelve los campos con error que la API imprimió al fallar el arranque.
 *
 * @param error - Simulación de `console.error` de la prueba.
 * @returns Los errores por variable, o `undefined` si no se imprimió nada.
 */
function getPrintedFieldErrors(error: ReturnType<typeof vi.spyOn>): Record<string, string[]> | undefined {
    return error.mock.calls[0]?.[1] as Record<string, string[]> | undefined;
}

describe('env', () => {
    beforeEach(() => {
        vi.stubEnv('JWT_SECRET', CLAVE_VALIDA);
        vi.stubEnv('DATABASE_URL', URL_POSTGRES);
        vi.stubEnv('MONGODB_URI', URL_MONGO);
        vi.stubEnv('ADMIN_NOMBRE', undefined);
        vi.stubEnv('ADMIN_IDENTIFICACION', undefined);
        vi.stubEnv('ADMIN_CORREO', undefined);
        vi.stubEnv('CORS_ORIGIN', undefined);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it('expone las variables validadas y convierte PORT a número', async () => {
        vi.stubEnv('PORT', '4000');
        vi.stubEnv('NODE_ENV', 'production');

        const { env } = await importFreshEnv();

        expect(env).toEqual({
            NODE_ENV: 'production',
            PORT: 4000,
            JWT_SECRET: CLAVE_VALIDA,
            DATABASE_URL: URL_POSTGRES,
            MONGODB_URI: URL_MONGO,
        });
    });

    it('usa el puerto 3000 cuando PORT no está definido', async () => {
        vi.stubEnv('PORT', undefined);

        const { env } = await importFreshEnv();

        expect(env.PORT).toBe(3000);
    });

    it('expone las variables del Administrador inicial sin espacios en los extremos', async () => {
        vi.stubEnv('ADMIN_NOMBRE', '  Ana Pérez  ');
        vi.stubEnv('ADMIN_IDENTIFICACION', '1052345678');
        vi.stubEnv('ADMIN_CORREO', ' ana@correo.com ');

        const { env } = await importFreshEnv();

        expect(env).toMatchObject({
            ADMIN_NOMBRE: 'Ana Pérez',
            ADMIN_IDENTIFICACION: '1052345678',
            ADMIN_CORREO: 'ana@correo.com',
        });
    });

    it.each([
        ['no existen', undefined],
        ['están vacías', ''],
        ['solo tienen espacios', '   '],
    ])('arranca y deja sin valor las variables del Administrador si %s', async (_caso, valor) => {
        vi.stubEnv('ADMIN_NOMBRE', valor);
        vi.stubEnv('ADMIN_IDENTIFICACION', valor);
        vi.stubEnv('ADMIN_CORREO', valor);
        const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

        const { env } = await importFreshEnv();

        expect(salida).not.toHaveBeenCalled();
        expect(env.ADMIN_NOMBRE).toBeUndefined();
        expect(env.ADMIN_IDENTIFICACION).toBeUndefined();
        expect(env.ADMIN_CORREO).toBeUndefined();
    });

    it('muestra los campos inválidos y termina el proceso con código 1', async () => {
        vi.stubEnv('DATABASE_URL', '');

        const { salida, error } = await importFailingEnv();

        expect(salida).toHaveBeenCalledWith(1);
        expect(error).toHaveBeenCalledWith(
            'Variables de entorno inválidas:',
            expect.objectContaining({ DATABASE_URL: expect.any(Array) }),
        );
    });

    describe('JWT_SECRET', () => {
        it('acepta una clave de exactamente 32 caracteres', async () => {
            const clave = 'a'.repeat(32);
            vi.stubEnv('JWT_SECRET', clave);
            const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

            const { env } = await importFreshEnv();

            expect(salida).not.toHaveBeenCalled();
            expect(env.JWT_SECRET).toBe(clave);
        });

        it('no modifica el valor aunque traiga espacios en los extremos', async () => {
            const clave = `  ${CLAVE_VALIDA}  `;
            vi.stubEnv('JWT_SECRET', clave);

            const { env } = await importFreshEnv();

            expect(env.JWT_SECRET).toBe(clave);
        });

        it.each([
            ['falta', undefined],
            ['está vacía', ''],
            ['tiene 31 caracteres', 'a'.repeat(31)],
            ['tiene 32 espacios', ' '.repeat(32)],
            ['tiene 31 caracteres y espacios en los extremos', ` ${'a'.repeat(31)} `],
        ])('no arranca si %s', async (_caso, valor) => {
            vi.stubEnv('JWT_SECRET', valor);

            const { salida, error } = await importFailingEnv();

            expect(salida).toHaveBeenCalledWith(1);
            expect(getPrintedFieldErrors(error)).toEqual({ JWT_SECRET: [expect.any(String)] });
        });

        it('indica en español que es obligatoria cuando falta', async () => {
            vi.stubEnv('JWT_SECRET', undefined);

            const { error } = await importFailingEnv();

            expect(getPrintedFieldErrors(error)?.JWT_SECRET?.[0]).toMatch(/obligatoria/);
        });

        it('indica la longitud mínima cuando es corta', async () => {
            vi.stubEnv('JWT_SECRET', 'corta');

            const { error } = await importFailingEnv();

            expect(getPrintedFieldErrors(error)?.JWT_SECRET?.[0]).toMatch(/32 caracteres/);
        });
    });

    describe('cadenas de conexión', () => {
        it.each([
            ['postgresql://', 'postgresql://u:p@localhost:5433/base'],
            ['postgres://', 'postgres://u:p@localhost:5433/base'],
        ])('acepta DATABASE_URL con %s', async (_protocolo, valor) => {
            vi.stubEnv('DATABASE_URL', valor);
            const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

            const { env } = await importFreshEnv();

            expect(salida).not.toHaveBeenCalled();
            expect(env.DATABASE_URL).toBe(valor);
        });

        it.each([
            ['mongodb://', 'mongodb://localhost:27017/base?replicaSet=rs0'],
            ['mongodb+srv://', 'mongodb+srv://u:p@cluster.ejemplo.net/base'],
            ['mongodb:// con varios nodos', 'mongodb://nodo1:27017,nodo2:27017/base?replicaSet=rs0'],
        ])('acepta MONGODB_URI con %s', async (_caso, valor) => {
            vi.stubEnv('MONGODB_URI', valor);
            const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

            const { env } = await importFreshEnv();

            expect(salida).not.toHaveBeenCalled();
            expect(env.MONGODB_URI).toBe(valor);
        });

        it.each([
            ['otro protocolo', 'mysql://u:p@localhost:3306/base'],
            ['la cadena de MongoDB', URL_MONGO],
            ['un texto sin protocolo', 'localhost:5433/edwar'],
            ['solo el protocolo', 'postgresql://'],
            ['un valor vacío', ''],
        ])('rechaza DATABASE_URL con %s', async (_caso, valor) => {
            vi.stubEnv('DATABASE_URL', valor);

            const { salida, error } = await importFailingEnv();

            expect(salida).toHaveBeenCalledWith(1);
            expect(getPrintedFieldErrors(error)).toEqual({ DATABASE_URL: [expect.any(String)] });
        });

        it.each([
            ['otro protocolo', 'redis://localhost:6379'],
            ['la cadena de PostgreSQL', URL_POSTGRES],
            ['un texto sin protocolo', 'localhost:27017/edwar'],
            ['solo el protocolo', 'mongodb://'],
            ['un valor vacío', ''],
        ])('rechaza MONGODB_URI con %s', async (_caso, valor) => {
            vi.stubEnv('MONGODB_URI', valor);

            const { salida, error } = await importFailingEnv();

            expect(salida).toHaveBeenCalledWith(1);
            expect(getPrintedFieldErrors(error)).toEqual({ MONGODB_URI: [expect.any(String)] });
        });

        it.each(['DATABASE_URL', 'MONGODB_URI'])('no arranca si falta %s', async (variable) => {
            vi.stubEnv(variable, undefined);

            const { salida, error } = await importFailingEnv();

            expect(salida).toHaveBeenCalledWith(1);
            expect(getPrintedFieldErrors(error)?.[variable]?.[0]).toMatch(/obligatoria/);
        });
    });

    describe('NODE_ENV y PORT', () => {
        it.each([['prod'], ['PRODUCTION'], ['']])('rechaza NODE_ENV=%j con un mensaje en español', async (valor) => {
            vi.stubEnv('NODE_ENV', valor);

            const { salida, error } = await importFailingEnv();

            expect(salida).toHaveBeenCalledWith(1);
            expect(getPrintedFieldErrors(error)).toEqual({ NODE_ENV: ['Debe ser development, test o production.'] });
        });

        it.each([
            ['abc'],
            ['0'],
            ['-1'],
            ['3.5'],
            [''],
            ['65536'],
            ['99999999'],
            ['9007199254740993'],
            ['1'.repeat(400)],
            ['0x10'],
            ['1e3'],
            ['0b11'],
            [' 3000 '],
            ['3000\n'],
            ['1_000'],
            ['٣٠٠٠'],
        ])('rechaza PORT=%j con un mensaje en español', async (valor) => {
            vi.stubEnv('PORT', valor);

            const { salida, error } = await importFailingEnv();

            expect(salida).toHaveBeenCalledWith(1);
            expect(getPrintedFieldErrors(error)).toEqual({
                PORT: ['Debe ser un número entero decimal entre 1 y 65535.'],
            });
        });

        it.each([
            ['1', 1],
            ['8080', 8080],
            ['65535', 65535],
            ['03000', 3000],
        ])('acepta PORT=%j como el puerto %i', async (valor, esperado) => {
            vi.stubEnv('PORT', valor);
            const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

            const { env } = await importFreshEnv();

            expect(salida).not.toHaveBeenCalled();
            expect(env.PORT).toBe(esperado);
        });
    });

    describe('varias variables inválidas', () => {
        it('las nombra todas en una sola salida y termina con código 1', async () => {
            vi.stubEnv('JWT_SECRET', undefined);
            vi.stubEnv('DATABASE_URL', undefined);

            const { salida, error } = await importFailingEnv();

            expect(salida).toHaveBeenCalledOnce();
            expect(salida).toHaveBeenCalledWith(1);
            expect(error).toHaveBeenCalledOnce();
            expect(Object.keys(getPrintedFieldErrors(error) ?? {}).sort()).toEqual(['DATABASE_URL', 'JWT_SECRET']);
        });
    });

    describe('valores secretos', () => {
        it('no imprime la clave del JWT cuando es inválida', async () => {
            vi.stubEnv('JWT_SECRET', 'secreto-corto-que-no-debe-salir');

            const { error } = await importFailingEnv();

            expect(error).toHaveBeenCalled();
            expect(JSON.stringify(error.mock.calls)).not.toContain('secreto-corto-que-no-debe-salir');
        });

        it('no imprime la contraseña de una cadena de conexión inválida', async () => {
            vi.stubEnv('DATABASE_URL', 'mysql://usuario:ClaveQueNoDebeSalir@localhost:3306/base');
            vi.stubEnv('MONGODB_URI', 'redis://usuario:OtraClaveSecreta@localhost:6379');

            const { error } = await importFailingEnv();

            const impreso = JSON.stringify(error.mock.calls);
            expect(impreso).not.toContain('ClaveQueNoDebeSalir');
            expect(impreso).not.toContain('OtraClaveSecreta');
        });

        it('no imprime las variables válidas cuando otra falla', async () => {
            vi.stubEnv('JWT_SECRET', CLAVE_VALIDA);
            vi.stubEnv('DATABASE_URL', 'mysql://x');

            const { error } = await importFailingEnv();

            const impreso = JSON.stringify(error.mock.calls);
            expect(impreso).not.toContain(CLAVE_VALIDA);
            expect(impreso).not.toContain(URL_MONGO);
        });
    });

    describe('claves de pruebas y producción', () => {
        const CLAVE_DE_PRUEBAS = `prueba-${'x'.repeat(32)}`;

        it('rechaza en producción una clave que empieza por «prueba-»', async () => {
            vi.stubEnv('NODE_ENV', 'production');
            vi.stubEnv('JWT_SECRET', CLAVE_DE_PRUEBAS);

            const { salida, error } = await importFailingEnv();

            expect(salida).toHaveBeenCalledWith(1);
            expect(getPrintedFieldErrors(error)).toEqual({ JWT_SECRET: [expect.stringContaining('producción')] });
            expect(JSON.stringify(error.mock.calls)).not.toContain(CLAVE_DE_PRUEBAS);
        });

        it.each([['Prueba-'], ['PRUEBA-'], ['pRuEbA-']])(
            'rechaza en producción la clave de pruebas escrita como «%s…»',
            async (prefijo) => {
                vi.stubEnv('NODE_ENV', 'production');
                vi.stubEnv('JWT_SECRET', `${prefijo}${'x'.repeat(32)}`);

                const { salida } = await importFailingEnv();

                expect(salida).toHaveBeenCalledWith(1);
            },
        );

        it('rechaza en producción la clave de pruebas aunque traiga espacios al inicio', async () => {
            vi.stubEnv('NODE_ENV', 'production');
            vi.stubEnv('JWT_SECRET', `  ${CLAVE_DE_PRUEBAS}`);

            const { salida } = await importFailingEnv();

            expect(salida).toHaveBeenCalledWith(1);
        });

        it('acepta en producción una clave aleatoria', async () => {
            vi.stubEnv('NODE_ENV', 'production');
            const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

            const { env } = await importFreshEnv();

            expect(salida).not.toHaveBeenCalled();
            expect(env.JWT_SECRET).toBe(CLAVE_VALIDA);
        });

        it('acepta en producción una clave que solo contiene «prueba-» más adentro', async () => {
            const clave = `clave-de-prueba-${'x'.repeat(32)}`;
            vi.stubEnv('NODE_ENV', 'production');
            vi.stubEnv('JWT_SECRET', clave);
            const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

            const { env } = await importFreshEnv();

            expect(salida).not.toHaveBeenCalled();
            expect(env.JWT_SECRET).toBe(clave);
        });

        it.each(['development', 'test'])('acepta la clave de pruebas con NODE_ENV=%s', async (ambiente) => {
            vi.stubEnv('NODE_ENV', ambiente);
            vi.stubEnv('JWT_SECRET', CLAVE_DE_PRUEBAS);
            const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

            const { env } = await importFreshEnv();

            expect(salida).not.toHaveBeenCalled();
            expect(env.JWT_SECRET).toBe(CLAVE_DE_PRUEBAS);
        });

        it('sin NODE_ENV asume development y acepta la clave de pruebas', async () => {
            vi.stubEnv('NODE_ENV', undefined);
            vi.stubEnv('JWT_SECRET', CLAVE_DE_PRUEBAS);
            const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

            const { env } = await importFreshEnv();

            expect(salida).not.toHaveBeenCalled();
            expect(env.NODE_ENV).toBe('development');
        });

        it('en producción, sin JWT_SECRET, informa solo de que falta y no lanza una excepción', async () => {
            vi.stubEnv('NODE_ENV', 'production');
            vi.stubEnv('JWT_SECRET', undefined);

            const { salida, error } = await importFailingEnv();

            expect(salida).toHaveBeenCalledWith(1);
            expect(getPrintedFieldErrors(error)?.JWT_SECRET).toEqual([expect.stringMatching(/obligatoria/)]);
        });

        it('en producción, si la clave de pruebas además es corta, informa de los dos motivos', async () => {
            vi.stubEnv('NODE_ENV', 'production');
            vi.stubEnv('JWT_SECRET', 'prueba-corta');

            const { error } = await importFailingEnv();

            const mensajes = getPrintedFieldErrors(error)?.JWT_SECRET ?? [];
            expect(mensajes).toHaveLength(2);
            expect(mensajes.join(' ')).toMatch(/32 caracteres/);
            expect(mensajes.join(' ')).toMatch(/producción/);
        });
    });

    describe('CORS_ORIGIN', () => {
        it.each([
            ['no existe', undefined],
            ['está vacía', ''],
            ['solo tiene espacios', '   '],
        ])('arranca y la deja sin valor si %s', async (_caso, valor) => {
            vi.stubEnv('CORS_ORIGIN', valor);
            const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

            const { env } = await importFreshEnv();

            expect(salida).not.toHaveBeenCalled();
            expect(env.CORS_ORIGIN).toBeUndefined();
        });

        it.each([
            'https://app.ejemplo.com',
            'http://localhost:5173',
            'https://app.ejemplo.com:8443',
            'http://127.0.0.1:3999',
            'http://[::1]:5173',
        ])('acepta el origen exacto %j', async (valor) => {
            vi.stubEnv('CORS_ORIGIN', valor);
            const salida = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

            const { env } = await importFreshEnv();

            expect(salida).not.toHaveBeenCalled();
            expect(env.CORS_ORIGIN).toBe(valor);
        });

        it('quita los espacios de los extremos', async () => {
            vi.stubEnv('CORS_ORIGIN', '  https://app.ejemplo.com  ');

            const { env } = await importFreshEnv();

            expect(env.CORS_ORIGIN).toBe('https://app.ejemplo.com');
        });

        it.each([
            '*',
            'null',
            'https://*.ejemplo.com',
            'https://app.ejemplo.com/',
            'https://app.ejemplo.com/ruta',
            'https://app.ejemplo.com?a=1',
            'https://usuario:clave@app.ejemplo.com',
            'app.ejemplo.com',
            'localhost:5173',
            'ftp://app.ejemplo.com',
            'HTTPS://APP.EJEMPLO.COM',
            'https://app.ejemplo.com:443',
            'http://app.ejemplo.com:80',
            'https://a.ejemplo.com,https://b.ejemplo.com',
            'https://a.ejemplo.com https://b.ejemplo.com',
            // Signos que `URL` admite en el host y que un navegador nunca envía
            'https://app.ejemplo.com,',
            'https://app.ejemplo.com;',
            'https://app.ejemplo.com"',
            "https://app.ejemplo.com'",
            'https://a.ejemplo.com,b.ejemplo.com',
            'https://{dominio}',
        ])('no arranca con %j y no muestra el valor', async (valor) => {
            vi.stubEnv('CORS_ORIGIN', valor);

            const { salida, error } = await importFailingEnv();

            expect(salida).toHaveBeenCalledWith(1);
            expect(getPrintedFieldErrors(error)).toEqual({
                CORS_ORIGIN: [expect.stringContaining('origen exacto')],
            });
            // `*` aparece en el propio mensaje, entre comillas latinas
            if (valor !== '*') expect(JSON.stringify(error.mock.calls)).not.toContain(valor);
        });
    });

    describe('isExactOrigin', () => {
        it.each([
            ['https://app.ejemplo.com', true],
            ['http://localhost:3000', true],
            ['https://app.ejemplo.com/', false],
            ['https://*.ejemplo.com', false],
            ['ws://app.ejemplo.com', false],
            ['https://app.ejemplo.com,', false],
            ['https://xn--and-6ma2c.com', true],
            ['http://mi_equipo:3000', true],
            ['https://app.ejemplo.com:99999', false],
            ['', false],
        ])('con %j devuelve %s', async (valor, esperado) => {
            const { isExactOrigin } = await importFreshEnv();

            expect(isExactOrigin(valor)).toBe(esperado);
        });
    });

    describe('isNonProductionSecret', () => {
        it.each([
            ['prueba-abc', true],
            ['  prueba-abc', true],
            ['prueba-', true],
            ['Prueba-abc', true],
            ['PRUEBA-ABC', true],
            ['	prueba-abc', true],
            ['una-prueba-abc', false],
            ['prueba', false],
            ['', false],
        ])('con %j devuelve %s', async (valor, esperado) => {
            const { isNonProductionSecret } = await importFreshEnv();

            expect(isNonProductionSecret(valor)).toBe(esperado);
        });
    });
});
