// Chặn migrate/TRUNCATE nhầm vào DB dev trước khi setup mở kết nối.
export function requireTestDatabaseUrl(value: string | undefined): string {
    let url: URL;
    try {
        url = new URL(value ?? '');
    } catch {
        throw new Error('Test setup requires an explicit URL for flash_sale_test');
    }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname !== '/flash_sale_test') {
        throw new Error('Test setup only permits the isolated flash_sale_test database');
    }
    return url.toString();
}

export function configureTestDatabase(env: NodeJS.ProcessEnv): string {
    const dbUrl = requireTestDatabaseUrl(env.TEST_DATABASE_URL ?? env.DATABASE_URL);
    const prismaUrl = new URL(dbUrl);
    prismaUrl.searchParams.set('schema', 'public');
    env.NODE_ENV = 'test';
    env.DATABASE_URL = prismaUrl.toString();
    env.DIRECT_URL = prismaUrl.toString();
    return dbUrl;
}
