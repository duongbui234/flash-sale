import { utilities as nestWinstonUtils } from 'nest-winston';
import * as winston from 'winston';
import { piiFormat } from 'src/common/pii/winston-pii.format';
import { requestContextMeta, resolveLogLevel } from './logger-context';
import { BoundedElasticsearchTransport, flatLogTransformer } from './bounded-elasticsearch.transport';

/**
 * Data stream app ghi thẳng khi có LOG_ELASTICSEARCH_URL. Khớp pattern `logs-flash-sale-*` mà
 * datasource Grafana và Logstash (log container do Filebeat gửi) dùng, nên mọi log nằm cùng một chỗ.
 */
export const APP_LOG_DATA_STREAM = 'logs-flash-sale-app';
export const DEFAULT_ES_BUFFER_LIMIT = 10_000;

export interface LogTransportEnv {
    NODE_ENV?: string;
    LOG_ELASTICSEARCH_URL?: string;
    LOG_ES_BUFFER_LIMIT?: string;
}

function parseBufferLimit(raw: string | undefined): number {
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : DEFAULT_ES_BUFFER_LIMIT;
}

/**
 * Production: chỉ ghi stdout dạng JSON. Agent trên node (Filebeat, xem deploy/k8s/observability/base/filebeat)
 * đọc log container, đệm trên đĩa và gửi qua Logstash vào Elasticsearch; app không tự lưu hay gửi log.
 *
 * - File transport chỉ bật ở development (đọc lại log khi chạy máy cá nhân). Trong container,
 *   file nằm trên đĩa tạm của pod và mất khi pod khởi động lại.
 * - ElasticsearchTransport chỉ bật khi đặt LOG_ELASTICSEARCH_URL (backend chạy ngoài container,
 *   không có agent nào đọc stdout). Luôn có trần bộ đệm và đếm dòng bị bỏ. Không đặt biến này
 *   ở nơi đã có Filebeat, nếu không mỗi dòng sẽ vào Elasticsearch hai lần.
 */
export function buildTransports(env: LogTransportEnv = process.env): winston.transport[] {
    const isDev = env.NODE_ENV === 'development';
    const transports: winston.transport[] = [
        new winston.transports.Console({
            format: winston.format.combine(
                piiFormat(), // Phase 16 — mask PII first
                winston.format.timestamp(),
                winston.format.ms(),
                isDev ? nestWinstonUtils.format.nestLike('FlashSale', { prettyPrint: true }) : winston.format.json(),
            ),
        }),
    ];

    if (isDev) {
        const fileFormat = winston.format.combine(piiFormat(), winston.format.timestamp(), winston.format.json());
        transports.push(
            new winston.transports.File({
                filename: 'logs/error.log',
                level: 'error',
                maxsize: 10 * 1024 * 1024, // 10MB → rotate file mới
                maxFiles: 5,
                format: fileFormat,
            }),
            new winston.transports.File({
                filename: 'logs/combined.log',
                maxsize: 50 * 1024 * 1024, // 50MB
                maxFiles: 10,
                format: fileFormat,
            }),
        );
    }

    const esUrl = env.LOG_ELASTICSEARCH_URL;
    if (esUrl) {
        transports.push(
            new BoundedElasticsearchTransport({
                level: 'info',
                clientOpts: { node: esUrl },
                dataStream: true,
                index: APP_LOG_DATA_STREAM,
                bufferLimit: parseBufferLimit(env.LOG_ES_BUFFER_LIMIT),
                // Template riêng của thư viện chỉ khớp `logs-app-default*`; data stream này dùng template
                // `logs-*-*` có sẵn của Elasticsearch 8, giống các data stream Logstash tạo.
                ensureIndexTemplate: false,
                transformer: flatLogTransformer,
                // Phase 16 — pre-mask logs before ES indexing
                format: winston.format.combine(piiFormat(), winston.format.timestamp(), winston.format.json()),
            }),
        );
    }

    return transports;
}

export const winstonConfig = {
    level: resolveLogLevel(),
    defaultMeta: requestContextMeta,
    transports: buildTransports(),
};
