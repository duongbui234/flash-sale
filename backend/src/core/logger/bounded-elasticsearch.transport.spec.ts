import type { Client } from '@elastic/elasticsearch';
import * as winston from 'winston';
import {
    BoundedElasticsearchTransport,
    flatLogTransformer,
    logShippingDropped,
} from './bounded-elasticsearch.transport';

/** Client giả: health và bulk trả về promise do test tự quyết định lúc nào xong. */
function fakeClient() {
    const pendingBulks: { resolve: (v: unknown) => void; reject: (e: Error) => void; body: unknown[] }[] = [];
    let healthy = false;
    const health = jest.fn(() => {
        if (healthy) {
            healthy = false; // lần sau treo: thư viện sẽ không tự gửi lại trong lúc test
            return Promise.resolve({});
        }
        return new Promise(() => undefined);
    });
    const client = {
        cluster: { health },
        bulk: jest.fn(
            ({ body }: { body: unknown[] }) =>
                new Promise((resolve, reject) => {
                    pendingBulks.push({ resolve, reject, body });
                }),
        ),
    };
    return {
        client: client as unknown as Client,
        pendingBulks,
        bulk: client.bulk,
        becomeHealthyOnce: () => {
            healthy = true;
        },
    };
}

const tick = () => new Promise((r) => setImmediate(r));
async function settle(rounds = 5) {
    for (let i = 0; i < rounds; i++) await tick();
}

async function dropped(reason: string): Promise<number> {
    const metric = await logShippingDropped.get();
    return metric.values.find((v) => v.labels.reason === reason)?.value ?? 0;
}

const opened: BoundedElasticsearchTransport[] = [];

/** Dừng hẹn giờ gửi lô của thư viện để Jest thoát sạch. */
function stopWriters() {
    for (const t of opened.splice(0)) {
        const writer = (t as unknown as { bulkWriter: { schedule: () => void; stop: () => void } }).bulkWriter;
        writer.schedule = () => undefined;
        writer.stop();
    }
}

function makeTransport(client: Client, bufferLimit: number) {
    const transport = new BoundedElasticsearchTransport({
        client,
        dataStream: true,
        index: 'logs-flash-sale-app',
        bufferLimit,
        ensureIndexTemplate: false,
        flushInterval: 60_000,
        transformer: flatLogTransformer,
        dropNoticeIntervalMs: 60_000,
    });
    opened.push(transport);
    const logger = winston.createLogger({ transports: [transport] });
    return { transport, logger };
}

describe('BoundedElasticsearchTransport', () => {
    let stderr: jest.SpyInstance;

    beforeEach(() => {
        logShippingDropped.reset();
        stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    });

    afterEach(() => {
        stopWriters();
        stderr.mockRestore();
    });

    it('Elasticsearch không trả lời: bộ đệm dừng ở bufferLimit, đếm phần bị bỏ, báo stderr một lần', async () => {
        const { client, bulk } = fakeClient();
        const { transport, logger } = makeTransport(client, 5);

        for (let i = 0; i < 12; i++) logger.info(`dòng ${i}`);
        await settle();

        // Thư viện gửi ngay dòng đầu (yêu cầu treo vì Elasticsearch chưa trả lời), 5 dòng
        // lấp đầy bộ đệm, 6 dòng còn lại bị bỏ và được đếm: 1 + 5 + 6 = 12.
        expect(bulk).toHaveBeenCalledTimes(1);
        expect(transport.buffered).toBe(5);
        expect(await dropped('buffer_full')).toBe(6);
        expect(stderr).toHaveBeenCalledTimes(1);
        expect(String(stderr.mock.calls[0][0])).toContain('"reason":"buffer_full"');
    });

    it('lô gửi lỗi xếp lại vượt trần: đếm phần bị cắt là requeue_overflow', async () => {
        const fake = fakeClient();
        fake.becomeHealthyOnce();
        const { transport, logger } = makeTransport(fake.client, 3);
        await settle();

        logger.info('lô đầu'); // bộ ghi đang rảnh: gửi ngay, nằm "đang bay"
        await settle();
        expect(fake.pendingBulks).toHaveLength(1);

        for (let i = 0; i < 3; i++) logger.info(`chờ ${i}`); // lấp đầy bộ đệm trong lúc lô đầu đang bay
        await settle();
        expect(transport.buffered).toBe(3);

        fake.pendingBulks[0].reject(new Error('connect ECONNREFUSED'));
        await settle();

        // 1 dòng đang bay + 3 dòng chờ = 4 > trần 3 → thư viện cắt 1 dòng khi xếp lại.
        expect(transport.buffered).toBe(3);
        expect(await dropped('requeue_overflow')).toBe(1);
    });

    it("nuốt sự kiện 'error' để logger không ném lỗi làm sập process", () => {
        const fake = fakeClient();
        const { transport, logger } = makeTransport(fake.client, 5);
        const loggerErrors = jest.fn();
        logger.on('error', loggerErrors);

        expect(transport.emit('error', new Error('Cannot connect to ES'))).toBe(true);
        expect(loggerErrors).not.toHaveBeenCalled();
        expect(String(stderr.mock.calls[0][0])).toContain('Cannot connect to ES');
    });

    it('từ chối bufferLimit không hợp lệ', () => {
        const { client } = fakeClient();
        expect(() => makeTransport(client, 0)).toThrow('bufferLimit');
    });
});

describe('flatLogTransformer', () => {
    it('đưa level, message và meta lên gốc, timestamp thành @timestamp', () => {
        const doc = flatLogTransformer({
            level: 'error',
            message: 'HTTP Server Error',
            meta: { timestamp: '2026-11-24T13:00:00.000Z', correlationId: 'req-1', statusCode: 500 },
        });
        expect(doc).toEqual({
            '@timestamp': '2026-11-24T13:00:00.000Z',
            level: 'error',
            message: 'HTTP Server Error',
            correlationId: 'req-1',
            statusCode: 500,
        });
    });

    it('không có timestamp thì dùng giờ hiện tại', () => {
        const doc = flatLogTransformer({ level: 'info', message: 'x', meta: {} });
        expect(typeof doc['@timestamp']).toBe('string');
    });
});
