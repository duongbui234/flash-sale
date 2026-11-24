import { utilities as nestWinstonUtils } from 'nest-winston';
import * as winston from 'winston';
import { ElasticsearchTransport } from 'winston-elasticsearch';
import { piiFormat } from 'src/common/pii/winston-pii.format';
import { requestContextMeta, resolveLogLevel } from './logger-context';

const transports: winston.transport[] = [
    new winston.transports.Console({
        format: winston.format.combine(
            piiFormat(), // Phase 16 — mask PII first
            winston.format.timestamp(),
            winston.format.ms(),
            process.env.NODE_ENV === 'development'
                ? nestWinstonUtils.format.nestLike('FlashSale', { prettyPrint: true })
                : winston.format.json(),
        ),
    }),
    // File transports — luôn bật để dev có thể test
    new winston.transports.File({
        filename: 'logs/error.log',
        level: 'error',
        maxsize: 10 * 1024 * 1024, // 10MB → rotate file mới
        maxFiles: 5,
        format: winston.format.combine(
            piiFormat(), // Phase 16 — mask PII first
            winston.format.timestamp(),
            winston.format.json(),
        ),
    }),
    new winston.transports.File({
        filename: 'logs/combined.log',
        maxsize: 50 * 1024 * 1024, // 50MB
        maxFiles: 10,
        format: winston.format.combine(
            piiFormat(), // Phase 16 — mask PII first
            winston.format.timestamp(),
            winston.format.json(),
        ),
    }),
];

// Phase 15 — Ship logs to Elasticsearch when LOG_ELASTICSEARCH_URL is set.
// Empty env → console + file transports only (dev experience preserved).
//
// Use Winston-dedicated data stream to avoid op_type conflict with Logstash.
const esUrl = process.env.LOG_ELASTICSEARCH_URL;
if (esUrl) {
    transports.push(
        new ElasticsearchTransport({
            level: 'info',
            clientOpts: { node: esUrl },
            dataStream: true,
            index: 'logs-app-flash-sale',
            // Phase 16 — pre-mask logs before ES indexing
            format: winston.format.combine(piiFormat(), winston.format.json()),
        }),
    );
}

export const winstonConfig = { level: resolveLogLevel(), defaultMeta: requestContextMeta, transports };
