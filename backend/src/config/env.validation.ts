import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
    // App
    NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
    PORT: Joi.number().default(3000),
    FRONTEND_URL: Joi.string().default('http://localhost:3000'),

    // Database
    DATABASE_URL: Joi.string().required(),

    // Redis
    REDIS_HOST: Joi.string().default('localhost'),
    REDIS_PORT: Joi.number().default(6379),
    REDIS_PASSWORD: Joi.string().optional().allow(''),

    // RabbitMQ
    RABBITMQ_HOST: Joi.string().default('localhost'),
    RABBITMQ_PORT: Joi.number().default(5672),
    RABBITMQ_USER: Joi.string().default('guest'),
    RABBITMQ_PASS: Joi.string().default('guest'),

    // MinIO
    MINIO_ENDPOINT: Joi.string().required(),
    MINIO_PORT: Joi.number().required(),
    MINIO_USE_SSL: Joi.boolean().default(false),
    MINIO_ACCESS_KEY: Joi.string().required(),
    MINIO_SECRET_KEY: Joi.string().required(),
    MINIO_BUCKET: Joi.string().required(),

    // JWT
    JWT_SECRET: Joi.string().required(),
    JWT_ACCESS_EXP: Joi.string().default('15m'),

    // Rate Limit
    RATE_LIMIT_MAX: Joi.number().default(100),
    RATE_LIMIT_WINDOW_MS: Joi.number().default(60000),

    // Security
    BCRYPT_ROUNDS: Joi.number().min(10).max(14).default(12),
});
