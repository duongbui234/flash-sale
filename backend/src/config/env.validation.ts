import * as Joi from 'joi';
import { WORKER_NAMES, unknownWorkerNames } from '../common/workers-off';

export const envValidationSchema = Joi.object({
    // App
    NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
    PORT: Joi.number().default(8000),
    FRONTEND_URL: Joi.string().default('http://localhost:3000'),

    // Database
    DATABASE_URL: Joi.string().required(),
    // Phase 13 Spec 2 — DIRECT_URL bypasses PgBouncer for migrations (prisma.config.ts).
    DIRECT_URL: Joi.string().required(),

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
    JWT_REFRESH_SECRET: Joi.string().required(),
    JWT_ACCESS_EXP: Joi.string().default('15m'),

    // Rate Limit
    RATE_LIMIT_MAX: Joi.number().default(100),
    RATE_LIMIT_WINDOW_MS: Joi.number().default(60000),

    // Security
    BCRYPT_ROUNDS: Joi.number().min(10).max(14).default(12),

    // Phase 8 — Payment service tuning
    PAYMENT_TIMEOUT_MINUTES: Joi.number().integer().min(1).max(60).default(15),
    PAYMENT_EXPIRY_BATCH_SIZE: Joi.number().integer().min(1).max(1000).default(100),
    PAYMENT_EXPIRY_LOCK_TTL_SECONDS: Joi.number().integer().min(10).max(300).default(50),

    // Phase 8 — VNPay (sandbox.vnpayment.vn)
    VNPAY_TMN_CODE: Joi.string().optional().allow(''),
    VNPAY_HASH_SECRET: Joi.string().optional().allow(''),
    VNPAY_BASE_URL: Joi.string().uri().default('https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'),
    VNPAY_API_URL: Joi.string().uri().default('https://sandbox.vnpayment.vn/merchant_webapi/api/transaction'),
    VNPAY_IPN_URL: Joi.string().uri().optional().allow(''),
    VNPAY_RETURN_URL: Joi.string().uri().default('http://localhost:3000/payment/result'),
    VNPAY_API_TIMEOUT_MS: Joi.number().integer().min(5000).max(60000).default(30000),
    VNPAY_LOCALE: Joi.string().valid('vn', 'en').default('vn'),

    // Phase 8 — Mock provider (dev/test only)
    MOCK_PAYMENT_DELAY_MS: Joi.number().integer().min(0).max(60000).default(3000),
    MOCK_PAYMENT_FAIL_RATE: Joi.number().min(0).max(1).default(0),
    MOCK_HASH_SECRET: Joi.string().min(10).default('mock-dev-secret-not-for-production'),

    // Phase 11 — Elasticsearch (Search & Discovery)
    ELASTICSEARCH_NODE: Joi.string().uri().default('http://localhost:9200'),
    ELASTICSEARCH_REQUEST_TIMEOUT_MS: Joi.number().integer().min(500).default(3000),
    ELASTICSEARCH_MAX_RETRIES: Joi.number().integer().min(0).default(2),

    // Phase 10 — Email
    EMAIL_TRANSPORT: Joi.string().valid('mailpit', 'sendgrid').default('mailpit'),
    MAIL_FROM: Joi.string().email({ tlds: false }).default('no-reply@flash-sale.local'),
    SMTP_HOST: Joi.string().default('localhost'),
    SMTP_PORT: Joi.number().default(1025),
    SMTP_USER: Joi.string().optional().allow(''),
    SMTP_PASS: Joi.string().optional().allow(''),
    SENDGRID_API_KEY: Joi.string().optional().allow(''),

    // Phase 13 Spec 1 — Resilience (circuit breaker timeouts & error thresholds)
    RESILIENCE_MOMO_CHARGE_TIMEOUT_MS: Joi.number().min(100).default(5000),
    RESILIENCE_MOMO_CHARGE_ERROR_THR_PCT: Joi.number().min(1).max(100).default(50),
    RESILIENCE_VNPAY_CHARGE_TIMEOUT_MS: Joi.number().min(100).default(5000),
    RESILIENCE_VNPAY_CHARGE_ERROR_THR_PCT: Joi.number().min(1).max(100).default(50),
    RESILIENCE_RABBITMQ_PUBLISH_TIMEOUT_MS: Joi.number().min(100).default(2000),
    RESILIENCE_RABBITMQ_PUBLISH_ERROR_THR_PCT: Joi.number().min(1).max(100).default(30),
    RESILIENCE_ES_BULK_INDEX_TIMEOUT_MS: Joi.number().min(100).default(3000),

    // Phase 13 Spec 1 — Lifecycle (graceful shutdown phase budgets)
    SHUTDOWN_PHASE1_MS: Joi.number().min(500).max(10_000).default(2000),
    SHUTDOWN_PHASE2_MS: Joi.number().min(1000).max(60_000).default(20_000),
    SHUTDOWN_PHASE3_MS: Joi.number().min(500).max(10_000).default(5000),

    // Phase 13 Spec 1 — Throttler (token-bucket rate limit)
    THROTTLER_FAIL_OPEN: Joi.boolean().default(true),
    THROTTLER_SEARCH_ANON_CAP: Joi.number().min(1).default(60),
    THROTTLER_SEARCH_ANON_RATE: Joi.number().min(0.01).default(1.0),
    THROTTLER_SEARCH_AUTH_CAP: Joi.number().min(1).default(120),
    THROTTLER_SEARCH_AUTH_RATE: Joi.number().min(0.01).default(2.0),
    THROTTLER_SUGGEST_CAP: Joi.number().min(1).default(300),
    THROTTLER_SUGGEST_RATE: Joi.number().min(0.01).default(5.0),
    THROTTLER_POPULAR_CAP: Joi.number().min(1).default(30),
    THROTTLER_POPULAR_RATE: Joi.number().min(0.01).default(0.5),
    THROTTLER_LOGIN_CAP: Joi.number().min(1).default(5),
    THROTTLER_LOGIN_RATE: Joi.number().min(0.001).default(0.083),
    THROTTLER_CHECKOUT_CAP: Joi.number().min(1).default(10),
    THROTTLER_CHECKOUT_RATE: Joi.number().min(0.001).default(0.166),

    // Phase 14 — Feature Flags
    FEATURE_FLAGS_L1_TTL_SECONDS: Joi.number().integer().min(1).max(3600).default(30),
    FEATURE_FLAGS_L2_TTL_SECONDS: Joi.number().integer().min(10).max(3600).default(60),
    FEATURE_FLAGS_PUBSUB_CHANNEL: Joi.string().default('feature-flags:invalidate'),

    // Phase 15 — Observability
    // Ngưỡng log của winston (core/logger/logger-context.ts đọc trực tiếp process.env)
    LOG_LEVEL: Joi.string()
        .valid('error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly')
        .insensitive()
        .optional(),
    LOG_ELASTICSEARCH_URL: Joi.string().uri().optional().allow(''),
    // Trần bộ đệm (số dòng) của transport Elasticsearch trong app; vượt trần thì bỏ và đếm
    LOG_ES_BUFFER_LIMIT: Joi.number().integer().min(1).optional(),
    OTEL_EXPORTER_OTLP_ENDPOINT: Joi.string().uri().optional().allow(''),
    OTEL_DEV_TRACES: Joi.string().valid('0', '1').optional().default('0'),

    // Strangler sang Go — tắt từng worker chạy ngầm (common/workers-off.ts).
    // Danh sách tên cách nhau dấu phẩy, mặc định rỗng; tên lạ ⇒ app không khởi động.
    NEST_WORKERS_OFF: Joi.string()
        .allow('')
        .default('')
        .custom((value: string) => {
            const unknown = unknownWorkerNames(value);
            if (unknown.length > 0) {
                throw new Error(`unknown worker: ${unknown.join(', ')} (valid: ${WORKER_NAMES.join(', ')})`);
            }
            return value;
        }),
});
