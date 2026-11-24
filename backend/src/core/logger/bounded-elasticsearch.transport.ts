import { Counter, register } from 'prom-client';
import { ElasticsearchTransport, ElasticsearchTransportOptions, LogData } from 'winston-elasticsearch';

/**
 * Số dòng log transport Elasticsearch đã bỏ. Không có metric này thì một đợt Elasticsearch
 * chết chỉ để lại "khoảng trống" trong Kibana mà không ai biết là mất bao nhiêu.
 *   - buffer_full:      bộ đệm đã đầy, dòng mới bị từ chối ngay ở cửa
 *   - requeue_overflow: một lô gửi lỗi, xếp lại vào bộ đệm thì vượt trần, phần dư bị cắt
 *   - send_failed:      thư viện báo lỗi hẳn (hết lượt thử lại, mất kết nối)
 */
export const logShippingDropped = new Counter({
    name: 'log_shipping_dropped_lines_total',
    help: 'Log lines the in-process Elasticsearch transport discarded',
    labelNames: ['reason'] as const,
    registers: [register],
});

export type DropReason = 'buffer_full' | 'requeue_overflow' | 'send_failed';

/** Phần nội bộ của winston-elasticsearch 0.19 mà lớp này dựa vào (bulk_writer.js). */
interface BulkWriterInternals {
    bulk: unknown[];
    append: (index: string, doc: unknown) => void;
    flush: () => Promise<unknown>;
}

export interface BoundedElasticsearchOptions extends ElasticsearchTransportOptions {
    /** Trần bộ đệm (số dòng). Bắt buộc: mặc định của thư viện là không giới hạn. */
    bufferLimit: number;
    /** Ghi một dòng cảnh báo ra stderr tối đa mỗi khoảng này khi có dòng bị bỏ. */
    dropNoticeIntervalMs?: number;
}

/**
 * Tài liệu Elasticsearch phẳng, cùng hình dạng với dòng JSON ghi ra stdout (mà Filebeat gửi đi):
 * `@timestamp`, `level`, `message` và mọi trường meta ở gốc (correlationId, context, statusCode…).
 * Transformer mặc định của thư viện đặt level vào `severity` và meta vào `fields.*`, nên Grafana
 * (logLevelField: level) không đọc được level và không lọc được theo correlationId.
 */
export function flatLogTransformer(logData: LogData): Record<string, unknown> {
    const { timestamp, ...meta } = logData.meta as Record<string, unknown>;
    return {
        ...meta,
        '@timestamp': typeof timestamp === 'string' ? timestamp : new Date().toISOString(),
        level: logData.level,
        message: logData.message as unknown,
    };
}

/**
 * ElasticsearchTransport có trần bộ đệm, đếm mọi dòng bị bỏ, và không bao giờ làm sập app.
 *
 * - Cửa vào: nếu bộ đệm + số dòng đang chờ transformer đã chạm trần thì bỏ dòng mới và đếm.
 *   Đếm ở đây chứ không để thư viện tự bỏ, vì thư viện bỏ mà không báo gì.
 * - Lô gửi lỗi: thư viện xếp lại lô vào bộ đệm rồi cắt phần vượt trần; lớp này đo phần bị cắt.
 *   Một lô lỗi một phần có thể bị đếm dư vài dòng đã vào Elasticsearch.
 * - Sự kiện 'error': winston chuyển nó thành 'error' của logger; logger không có listener thì
 *   Node ném lỗi trong một Promise → unhandled rejection → process chết. Lớp này nuốt sự kiện,
 *   đếm và báo ra stderr.
 */
export class BoundedElasticsearchTransport extends ElasticsearchTransport {
    private readonly limit: number;
    private readonly noticeIntervalMs: number;
    private pending = 0;
    private appendedDuringFlush = 0;
    private appendedTotal = 0;
    private flushFailed = false;
    private droppedSinceNotice = 0;
    private lastNoticeAt = 0;

    constructor(opts: BoundedElasticsearchOptions) {
        if (!Number.isInteger(opts.bufferLimit) || opts.bufferLimit <= 0) {
            throw new Error(`bufferLimit phải là số nguyên dương, nhận ${String(opts.bufferLimit)}`);
        }
        super({ ...opts, buffering: true });
        this.limit = opts.bufferLimit;
        this.noticeIntervalMs = opts.dropNoticeIntervalMs ?? 60_000;

        const writer = this.writer();
        const append = writer.append.bind(writer);
        writer.append = (index, doc) => {
            // Dòng chuyển từ "đang chờ transformer" sang bộ đệm: trừ pending ngay lúc này,
            // nếu đợi promise của super.log xong mới trừ thì dòng bị tính hai lần trong một nhịp.
            if (this.pending > 0) this.pending--;
            this.appendedDuringFlush++;
            this.appendedTotal++;
            append(index, doc);
        };
        const flush = writer.flush.bind(writer);
        writer.flush = async () => {
            const inFlight = writer.bulk.length;
            this.appendedDuringFlush = 0;
            this.flushFailed = false;
            const result = await flush();
            if (this.flushFailed) {
                const cut = inFlight + this.appendedDuringFlush - writer.bulk.length;
                if (cut > 0) this.recordDrop('requeue_overflow', cut);
            }
            return result;
        };
    }

    override log(info: unknown, callback: () => void): void {
        if (this.writer().bulk.length + this.pending >= this.limit) {
            this.recordDrop('buffer_full', 1);
            callback();
            return;
        }
        this.pending++;
        // super.log là async (await transformer rồi mới append; append trừ pending). Nếu nó lỗi
        // trước khi append (transformer ném) thì dòng đó mất: trừ pending, đếm, không làm sập app.
        const appendedBefore = this.appendedTotal;
        // ElasticsearchTransport.log luôn có (async); kiểu TransportStream khai báo nó là tùy chọn.
        const pending = super.log?.(info, callback) as unknown as Promise<void> | undefined;
        Promise.resolve(pending).catch((err: unknown) => {
            if (this.appendedTotal === appendedBefore && this.pending > 0) this.pending--;
            this.recordDrop('send_failed', 1, err);
        });
    }

    override emit(event: string | symbol, ...args: unknown[]): boolean {
        if (event === 'warning') this.flushFailed = true;
        if (event === 'error') {
            this.recordDrop('send_failed', 0, args[0]);
            return true;
        }
        return super.emit(event, ...args);
    }

    /** Số dòng đang nằm trong bộ đệm (để test và để quan sát). */
    get buffered(): number {
        return this.writer().bulk.length;
    }

    private writer(): BulkWriterInternals {
        return (this as unknown as { bulkWriter: BulkWriterInternals }).bulkWriter;
    }

    private recordDrop(reason: DropReason, count: number, err?: unknown): void {
        if (count > 0) logShippingDropped.inc({ reason }, count);
        this.droppedSinceNotice += count;
        const now = Date.now();
        if (now - this.lastNoticeAt < this.noticeIntervalMs) return;
        this.lastNoticeAt = now;
        // stderr trực tiếp, không qua winston: ghi log về chuyện mất log qua chính logger sẽ lặp vô hạn.
        process.stderr.write(
            `${JSON.stringify({
                level: 'warn',
                message: 'Elasticsearch log transport dropping lines',
                reason,
                droppedSinceLastNotice: this.droppedSinceNotice,
                error: err instanceof Error ? err.message : undefined,
            })}\n`,
        );
        this.droppedSinceNotice = 0;
    }
}
