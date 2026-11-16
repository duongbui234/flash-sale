// ============================================================================
// OpenTelemetry SDK init — BẮT BUỘC load trước NestFactory.
//
// Module này phải import ở dòng đầu tiên main.ts qua side-effect import:
//   import './observability/tracing';
//
// Kỹ thuật: auto-instrumentations-node monkey-patch các Node module (http, pg,
// amqplib, ...) tại load-time. Nếu start SDK sau khi NestJS load xong → các
// module đã ở require cache không bị patch → trace bị thiếu spans.
// ============================================================================

import { NodeSDK } from '@opentelemetry/sdk-node';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { ConsoleSpanExporter, BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { propagation } from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { Logger } from '@nestjs/common';

const logger = new Logger('OpenTelemetry');

// Giữ các query mặc định và che thêm chữ ký/token của ứng dụng ở cả hai chiều HTTP.
const redactedQueryParams = [
    'sig',
    'Signature',
    'AWSAccessKeyId',
    'X-Goog-Signature',
    'X-Amz-Signature',
    'X-Amz-Credential',
    'X-Amz-Security-Token',
    'vnp_SecureHash',
    'token',
    'access_token',
];

// W3C Trace Context standard — default propagator. Header "traceparent" + "tracestate".
// Set explicitly để chắc chắn (auto-instrumentations-node mặc định cũng dùng W3C).
propagation.setGlobalPropagator(new W3CTraceContextPropagator());

// Resource attributes — gắn vào mọi span để filter ở backend (Jaeger/Tempo).
// OTel JS 2.x: Resource là type-only, dùng factory resourceFromAttributes() thay vì new Resource().
const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: process.env['OTEL_SERVICE_NAME'] ?? 'flash-sale-backend',
    [ATTR_SERVICE_VERSION]: process.env['npm_package_version'] ?? '0.0.1',
    'deployment.environment': process.env['NODE_ENV'] ?? 'development',
});

// ConsoleSpanExporter chỉ bật khi OTEL_DEV_TRACES=1 — mặc định OFF để giảm noise log.
// Nhớ: propagator W3C vẫn work mà không cần exporter → trace context vẫn bridge
// được giữa HTTP → outbox → AMQP. Chỉ là không "thấy" span trong console.
// Bật khi cần debug trace tree: OTEL_DEV_TRACES=1 npm run start:dev
const enableConsoleExport = process.env['OTEL_DEV_TRACES'] === '1';

const sdkConfig: ConstructorParameters<typeof NodeSDK>[0] = {
    resource,
    instrumentations: [
        getNodeAutoInstrumentations({
            // Auto-instrument đa số module phổ biến.
            // Tắt fs instrumentation: quá nhiều span (mỗi readFile) — nhiễu log dev.
            '@opentelemetry/instrumentation-fs': { enabled: false },
            // pg: bật để track query latency (đã cài qua sub-dep của sdk-node).
            '@opentelemetry/instrumentation-pg': { enabled: true },
            // http: bật để bridge incoming request → active context.
            '@opentelemetry/instrumentation-http': {
                enabled: true,
                redactedQueryParams,
                redactedQueryParamsServer: redactedQueryParams,
                // Bỏ qua healthcheck endpoint khỏi trace — giảm noise.
                ignoreIncomingRequestHook: (req) => req.url === '/health' || req.url === '/metrics',
            },
            // amqplib: bridge AMQP publish/consume — quan trọng cho Outbox flow.
            '@opentelemetry/instrumentation-amqplib': { enabled: true },
        }),
    ],
};

if (enableConsoleExport) {
    sdkConfig.spanProcessor = new BatchSpanProcessor(new ConsoleSpanExporter(), {
        maxQueueSize: 1024,
        maxExportBatchSize: 64,
        scheduledDelayMillis: 1000,
    });
    logger.log('OpenTelemetry: ConsoleSpanExporter enabled (OTEL_DEV_TRACES=1)');
}

// Phase 15 — Ship traces to Elastic APM Server via OTLP/HTTP.
// Set OTEL_EXPORTER_OTLP_ENDPOINT to enable (e.g., http://localhost:8200 dev,
// http://apm-server:8200 k8s). Empty → no trace export (instrumentation still
// runs, propagators still work for log↔trace correlation).
const otlpEndpoint = process.env['OTEL_EXPORTER_OTLP_ENDPOINT'];
if (otlpEndpoint) {
    sdkConfig.traceExporter = new OTLPTraceExporter({
        url: `${otlpEndpoint}/v1/traces`,
    });
    logger.log(`OpenTelemetry: OTLP exporter enabled → ${otlpEndpoint}/v1/traces`);
}

const sdk = new NodeSDK(sdkConfig);

// Start SDK đồng bộ (synchronous) — phải xong trước khi NestFactory chạy.
sdk.start();
logger.log(`OpenTelemetry SDK started — service=${process.env['OTEL_SERVICE_NAME'] ?? 'flash-sale-backend'}`);

// Graceful shutdown: flush span pending khi process dừng.
const shutdown = async (): Promise<void> => {
    try {
        await sdk.shutdown();
        logger.log('OpenTelemetry SDK shutdown completed');
    } catch (err) {
        logger.error('OpenTelemetry SDK shutdown failed', err);
    }
};

process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
