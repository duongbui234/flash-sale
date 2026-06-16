export interface AppConfig {
    nodeEnv: 'development' | 'test' | 'production';
    port: number;
    frontendUrl: string;
    database: { url: string };
    redis: { host: string; port: number; password?: string; db?: number };
    rabbitmq: { host: string; port: number; user: string; pass: string };
    minio: { endpoint: string; port: number; useSsl: boolean; accessKey: string; secretKey: string; bucket: string };
    jwt: { secret: string; refreshSecret: string; accessExp: string };
    rateLimit: { max: number; windowMs: number };
}

export default (): AppConfig => ({
    nodeEnv: (process.env.NODE_ENV as AppConfig['nodeEnv']) || 'development',
    port: parseInt(process.env.PORT || '8000', 10),
    frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',
    database: { url: process.env.DATABASE_URL! },
    redis: {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password: process.env.REDIS_PASSWORD || '',
        db: parseInt(process.env.REDIS_DB || '0', 10),
    },
    rabbitmq: {
        host: process.env.RABBITMQ_HOST || 'localhost',
        port: parseInt(process.env.RABBITMQ_PORT || '5672', 10),
        user: process.env.RABBITMQ_USER || 'guest',
        pass: process.env.RABBITMQ_PASS || 'guest',
    },
    minio: {
        endpoint: process.env.MINIO_ENDPOINT!,
        port: parseInt(process.env.MINIO_PORT || '9000', 10),
        useSsl: process.env.MINIO_USE_SSL === 'true',
        accessKey: process.env.MINIO_ACCESS_KEY!,
        secretKey: process.env.MINIO_SECRET_KEY!,
        bucket: process.env.MINIO_BUCKET!,
    },
    jwt: {
        secret: process.env.JWT_SECRET!,
        refreshSecret: process.env.JWT_REFRESH_SECRET!,
        accessExp: process.env.JWT_ACCESS_EXP || '15m',
    },
    rateLimit: {
        max: parseInt(process.env.RATE_LIMIT_MAX || '100', 10),
        windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10),
    },
});
