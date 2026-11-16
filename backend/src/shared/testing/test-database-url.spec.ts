import { configureTestDatabase, requireTestDatabaseUrl } from './test-database-url';

describe('requireTestDatabaseUrl', () => {
    const url = (database: string) => {
        const value = new URL(`postgresql://127.0.0.1:1/${database}`);
        value.username = 'unit_test';
        value.password = 'not-a-secret';
        return value.toString();
    };

    it('accepts the explicitly configured isolated test database', () => {
        expect(requireTestDatabaseUrl(url('flash_sale_test'))).toBe(url('flash_sale_test'));
    });

    it.each([undefined, '', 'invalid-url', url('flashsale'), url('postgres'), 'https://localhost/flash_sale_test'])(
        'rejects an unsafe migration/TRUNCATE target without leaking its URL',
        (value) => {
            expect(() => requireTestDatabaseUrl(value)).toThrow('flash_sale_test');
            try {
                requireTestDatabaseUrl(value);
            } catch (error) {
                expect((error as Error).message).not.toContain('not-a-secret');
            }
        },
    );
});

describe('configureTestDatabase', () => {
    it('replaces inherited application URLs before workers start', () => {
        const env: NodeJS.ProcessEnv = {
            TEST_DATABASE_URL: 'postgresql://127.0.0.1:1/flash_sale_test',
            DATABASE_URL: 'postgresql://127.0.0.1:1/development',
            DIRECT_URL: 'postgresql://127.0.0.1:1/development',
        };
        configureTestDatabase(env);
        expect(env.DATABASE_URL).toBe('postgresql://127.0.0.1:1/flash_sale_test?schema=public');
        expect(env.DIRECT_URL).toBe(env.DATABASE_URL);
        expect(env.NODE_ENV).toBe('test');
    });

    it('rejects a dev URL before mutating the environment', () => {
        const env = { DATABASE_URL: 'postgresql://127.0.0.1:1/development' };
        const before = { ...env };
        expect(() => configureTestDatabase(env)).toThrow('flash_sale_test');
        expect(env).toEqual(before);
    });
});
