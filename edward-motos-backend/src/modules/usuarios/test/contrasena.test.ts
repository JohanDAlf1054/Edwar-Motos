import { findUnmetPasswordRules } from '@edwar-motos/shared';
import * as argon2 from 'argon2';
import { describe, expect, it, vi } from 'vitest';
import { generateTemporaryPassword, hashPassword, verifyPassword } from '../contrasena.js';

describe('generateTemporaryPassword', () => {
    it('genera 10 caracteres con mayúscula, minúscula, número y símbolo (RNF04)', () => {
        // Es aleatoria: se repite para no dar por buena una combinación afortunada
        for (let i = 0; i < 500; i++) {
            const contrasena = generateTemporaryPassword();

            expect(contrasena).toHaveLength(10);
            expect(contrasena).toMatch(/[A-Z]/);
            expect(contrasena).toMatch(/[a-z]/);
            expect(contrasena).toMatch(/[0-9]/);
            expect(contrasena).toMatch(/[!@#$%*+\-=?]/);
            expect(contrasena).not.toMatch(/[Il1O0\s]/);
            // Con la misma función que valida la contraseña que escribe un usuario (HT-04)
            expect(findUnmetPasswordRules(contrasena)).toEqual([]);
        }
    });

    it('obtiene todo el azar del generador criptográfico', async () => {
        // Con randomInt fijo la contraseña tiene que repetirse; si no, hay otra fuente de azar
        vi.resetModules();
        const randomInt = vi.fn(() => 0);
        vi.doMock('node:crypto', () => ({ randomInt }));
        const mathRandom = vi.spyOn(Math, 'random');
        try {
            const modulo = await import('../contrasena.js');

            expect(modulo.generateTemporaryPassword()).toBe(modulo.generateTemporaryPassword());
            expect(randomInt).toHaveBeenCalled();
            expect(mathRandom).not.toHaveBeenCalled();
        } finally {
            mathRandom.mockRestore();
            vi.doUnmock('node:crypto');
            vi.resetModules();
        }
    });

    it('no repite contraseñas', () => {
        const generadas = new Set(Array.from({ length: 500 }, generateTemporaryPassword));

        expect(generadas.size).toBe(500);
    });

    it('no deja la mayúscula siempre en la primera posición', () => {
        const primeros = Array.from({ length: 200 }, () => generateTemporaryPassword().charAt(0));

        expect(primeros.some((caracter) => !/[A-Z]/.test(caracter))).toBe(true);
    });
});

describe('hashPassword', () => {
    it('devuelve un hash argon2id que verifica la contraseña y no la contiene', async () => {
        const hash = await hashPassword('Temporal.2026');

        expect(hash.startsWith('$argon2id$')).toBe(true);
        expect(hash).not.toContain('Temporal.2026');
        expect(hash.length).toBeLessThanOrEqual(255); // VARCHAR(255) de contrasenaHash
        await expect(argon2.verify(hash, 'Temporal.2026')).resolves.toBe(true);
        await expect(argon2.verify(hash, 'temporal.2026')).resolves.toBe(false);
    });

    it('usa 64 MiB de memoria, 3 pasadas y 4 hilos', async () => {
        // Fija el costo: si una actualización o un cambio lo bajara, la prueba avisa
        await expect(hashPassword('Temporal.2026')).resolves.toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=4\$/);
    });

    it('usa una sal distinta cada vez', async () => {
        const [primero, segundo] = await Promise.all([hashPassword('Igual.123'), hashPassword('Igual.123')]);

        expect(primero).not.toBe(segundo);
    });

    it('propaga el fallo de argon2, por ejemplo si no puede reservar la memoria', async () => {
        // No se puede agotar la memoria a propósito: se simula el rechazo de la librería
        vi.resetModules();
        vi.doMock('argon2', () => ({
            argon2id: 2,
            hash: vi.fn().mockRejectedValue(new Error('Memory allocation error')),
        }));
        try {
            const modulo = await import('../contrasena.js');

            await expect(modulo.hashPassword('Temporal.2026')).rejects.toThrow('Memory allocation error');
        } finally {
            vi.doUnmock('argon2');
            vi.resetModules();
        }
    });
});

describe('verifyPassword', () => {
    it('acepta la contraseña original', async () => {
        const hash = await hashPassword('Temporal.2026');

        await expect(verifyPassword(hash, 'Temporal.2026')).resolves.toBe(true);
    });

    it('rechaza una contraseña distinta, aunque solo cambie una mayúscula', async () => {
        const hash = await hashPassword('Temporal.2026');

        await expect(verifyPassword(hash, 'temporal.2026')).resolves.toBe(false);
        await expect(verifyPassword(hash, 'Temporal.2027')).resolves.toBe(false);
    });

    it('rechaza una contraseña vacía contra el hash de una que no lo es', async () => {
        const hash = await hashPassword('Temporal.2026');

        await expect(verifyPassword(hash, '')).resolves.toBe(false);
    });

    it('verifica contraseñas con tildes, ñ y emojis', async () => {
        const hash = await hashPassword('Contraseña-ñandú-🔒1');

        await expect(verifyPassword(hash, 'Contraseña-ñandú-🔒1')).resolves.toBe(true);
        await expect(verifyPassword(hash, 'Contrasena-nandu-🔒1')).resolves.toBe(false);
    });

    // La misma contraseña tal como la envían dos teclados: «é» como un carácter, o letra y tilde
    const compuesta = 'Contraseña-é1'.normalize('NFC');
    const descompuesta = compuesta.normalize('NFD');

    it.each([
        ['se guarda compuesta y se escribe descompuesta', compuesta, descompuesta],
        ['se guarda descompuesta y se escribe compuesta', descompuesta, compuesta],
    ])('coincide cuando %s', async (_caso, guardada, escrita) => {
        expect(descompuesta).not.toBe(compuesta); // la prueba no pasa por comparar el mismo texto
        const hash = await hashPassword(guardada);

        await expect(verifyPassword(hash, escrita)).resolves.toBe(true);
        // El hash es el de la forma compuesta, venga como venga
        await expect(argon2.verify(hash, compuesta)).resolves.toBe(true);
        await expect(argon2.verify(hash, descompuesta)).resolves.toBe(false);
    });

    it('no aplica otra transformación: un espacio o una tilde de diferencia no coinciden', async () => {
        const hash = await hashPassword(compuesta);

        await expect(verifyPassword(hash, `${compuesta} `)).resolves.toBe(false);
        await expect(verifyPassword(hash, ` ${compuesta}`)).resolves.toBe(false);
        await expect(verifyPassword(hash, compuesta.replace('é', 'e'))).resolves.toBe(false);
        // NFC no iguala caracteres solo parecidos, como una cifra de ancho completo
        await expect(verifyPassword(hash, compuesta.replace('1', '１'))).resolves.toBe(false);
    });

    it('devuelve false, sin normalizar, ante una contraseña desmesurada que detendría la API', async () => {
        const hash = await hashPassword(compuesta);
        const normalizar = vi.spyOn(String.prototype, 'normalize');
        try {
            await expect(verifyPassword(hash, 'a'.repeat(1025))).resolves.toBe(false);
            expect(normalizar).not.toHaveBeenCalled();
        } finally {
            normalizar.mockRestore();
        }
    });

    it('calcula y verifica hasta 1024 unidades, y rechaza el hash de una más larga', async () => {
        const enElTope = 'a'.repeat(1024);

        await expect(verifyPassword(await hashPassword(enElTope), enElTope)).resolves.toBe(true);
        await expect(hashPassword(`${enElTope}a`)).rejects.toThrow(RangeError);
        // El error no repite la contraseña, porque termina en el registro técnico
        await expect(hashPassword(`${enElTope}a`)).rejects.not.toThrow(/aaaa/);
    });

    it('devuelve false, sin lanzar, ante un hash ilegible', async () => {
        const hash = await hashPassword('Temporal.2026');
        const ilegibles = [
            '',
            'abc',
            'Temporal.2026', // texto plano guardado por error
            hash.slice(0, 20), // truncado dentro de los parámetros
            hash.slice(0, hash.lastIndexOf('$')), // sin el campo del hash
            hash.replace('$argon2id$', '$argon2i$'), // otra variante
            '$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234', // bcrypt
            '$argon2id$v=19$m=65536,t=3,p=4$AAAA$BBBBBB', // sal demasiado corta
            ' ' + hash, // espacio al inicio
            hash + '\n', // salto de línea al final
        ];

        for (const ilegible of ilegibles) {
            await expect(verifyPassword(ilegible, 'Temporal.2026'), JSON.stringify(ilegible)).resolves.toBe(false);
        }
    });

    it.each([
        ['memoria de 1 KiB', 'm=1,t=1,p=1'],
        ['cero pasadas', 'm=65536,t=0,p=4'],
        ['cero hilos', 'm=65536,t=3,p=0'],
        ['memoria menor que 8 KiB por hilo', 'm=31,t=3,p=4'],
        ['memoria por encima del tope de 128 MiB', 'm=131073,t=3,p=4'],
        ['memoria enorme que obligaría a reservar gigabytes', 'm=999999999,t=3,p=4'],
        ['demasiadas pasadas', 'm=65536,t=11,p=4'],
        ['demasiados hilos', 'm=65536,t=3,p=9'],
        ['el tope viejo de 1 GiB, 100 pasadas y 64 hilos', 'm=1048576,t=100,p=64'],
        ['parámetros que no caben en 9 dígitos', 'm=1234567890,t=3,p=4'],
        ['una versión que no es la 19', 'v=16,m=65536,t=3,p=4'],
    ])('devuelve false, sin lanzar ni llamar a argon2, con %s', async (_caso, parametros) => {
        const verify = vi.fn();
        vi.resetModules();
        vi.doMock('argon2', () => ({ argon2id: 2, verify }));
        try {
            const modulo = await import('../contrasena.js');
            const hash = parametros.startsWith('v=')
                ? `$argon2id$${parametros.replace(/^v=\d+,/, 'v=16$')}$AAAAAAAAAAA$BBBBBB`
                : `$argon2id$v=19$${parametros}$AAAAAAAAAAA$BBBBBB`;

            await expect(modulo.verifyPassword(hash, 'Temporal.2026')).resolves.toBe(false);
            expect(verify).not.toHaveBeenCalled();
        } finally {
            vi.doUnmock('argon2');
            vi.resetModules();
        }
    });

    it.each([
        ['el mínimo: 1 pasada, 1 hilo y 8 KiB', 'm=8,t=1,p=1'],
        ['8 KiB por hilo exactos', 'm=32,t=3,p=4'],
        ['el tope de memoria', 'm=131072,t=3,p=4'],
        ['el tope de pasadas y de hilos', 'm=65536,t=10,p=8'],
    ])('pasa a argon2 un hash legible con %s', async (_caso, parametros) => {
        const verify = vi.fn().mockResolvedValue(true);
        vi.resetModules();
        vi.doMock('argon2', () => ({ argon2id: 2, verify }));
        try {
            const modulo = await import('../contrasena.js');
            const hash = `$argon2id$v=19$${parametros}$AAAAAAAAAAA$BBBBBB`;

            await expect(modulo.verifyPassword(hash, 'Temporal.2026')).resolves.toBe(true);
            expect(verify).toHaveBeenCalledWith(hash, 'Temporal.2026');
        } finally {
            vi.doUnmock('argon2');
            vi.resetModules();
        }
    });

    it('devuelve false, y no lanza, con los parámetros imposibles que argon2 rechazaría con un error', async () => {
        // Con la librería real: estos hashes pasan el CHECK de la base y argon2.verify lanzaría
        const hash = await hashPassword('Temporal.2026');

        await expect(verifyPassword(hash.replace('m=65536,t=3,p=4', 'm=1,t=1,p=1'), 'Temporal.2026')).resolves.toBe(
            false,
        );
        await expect(verifyPassword(hash.replace('t=3', 't=0'), 'Temporal.2026')).resolves.toBe(false);
        await expect(verifyPassword(hash.replace('p=4', 'p=0'), 'Temporal.2026')).resolves.toBe(false);
    });

    it.each([
        ['null', null],
        ['undefined', undefined],
        ['un número', 123],
        ['un objeto', {}],
        ['un arreglo', ['Temporal.2026']],
        ['un booleano', true],
    ])('devuelve false, sin lanzar, si la contraseña es %s', async (_caso, valor) => {
        const hash = await hashPassword('Temporal.2026');

        await expect(verifyPassword(hash, valor as unknown as string)).resolves.toBe(false);
    });

    it('devuelve false con un hash truncado en su último campo en lugar de aceptarlo', async () => {
        const hash = await hashPassword('Temporal.2026');

        await expect(verifyPassword(hash.slice(0, -5), 'Temporal.2026')).resolves.toBe(false);
    });

    it('propaga el fallo de argon2 con un hash legible, por ejemplo si no puede reservar la memoria', async () => {
        const hash = await hashPassword('Temporal.2026');
        vi.resetModules();
        vi.doMock('argon2', () => ({
            argon2id: 2,
            verify: vi.fn().mockRejectedValue(new Error('Memory allocation error')),
        }));
        try {
            const modulo = await import('../contrasena.js');

            await expect(modulo.verifyPassword(hash, 'Temporal.2026')).rejects.toThrow('Memory allocation error');
        } finally {
            vi.doUnmock('argon2');
            vi.resetModules();
        }
    });

    it('no llama a argon2 cuando el hash es ilegible', async () => {
        const verify = vi.fn();
        vi.resetModules();
        vi.doMock('argon2', () => ({ argon2id: 2, verify }));
        try {
            const modulo = await import('../contrasena.js');

            await expect(modulo.verifyPassword('$2b$12$noesargon2', 'x')).resolves.toBe(false);
            expect(verify).not.toHaveBeenCalled();
        } finally {
            vi.doUnmock('argon2');
            vi.resetModules();
        }
    });
});
