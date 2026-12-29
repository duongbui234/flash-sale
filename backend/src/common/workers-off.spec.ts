import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { envValidationSchema } from 'src/config/env.validation';
import { WORKER_NAMES, parseWorkerList } from './workers-off';

// Phần kiểm cờ NEST_WORKERS_OFF: tách danh sách, đọc env một lần, Joi chặn tên lạ.
// Nhánh bật/tắt của từng worker nằm ở workers-off.wiring.spec.ts.

describe('NEST_WORKERS_OFF — Joi (config/env.validation.ts)', () => {
    const schema = envValidationSchema.extract('NEST_WORKERS_OFF');

    it('từ chối tên lạ', () => {
        expect(schema.validate('abc').error).toBeDefined();
        expect(schema.validate('file-gc,outbox-publish').error?.message).toContain('outbox-publish');
    });

    it('nhận chuỗi rỗng, mặc định rỗng', () => {
        expect(schema.validate('').error).toBeUndefined();
        expect(schema.validate(undefined).value).toBe('');
    });

    it('nhận từng tên hợp lệ và cả danh sách (khoảng trắng, phần tử rỗng bỏ qua)', () => {
        for (const name of WORKER_NAMES) {
            expect(schema.validate(name).error).toBeUndefined();
        }
        expect(schema.validate(WORKER_NAMES.join(',')).error).toBeUndefined();
        expect(schema.validate(' search-popular , file-gc,').error).toBeUndefined();
    });

    it('nhận 4 tên worker giao dịch (SP4b), vẫn chặn tên gần giống', () => {
        for (const name of ['stock-reservation', 'order-expiry', 'payment-expiry', 'order-auto-complete']) {
            expect(schema.validate(name).error).toBeUndefined();
        }
        expect(schema.validate('order-expiry,payment-expire').error?.message).toContain('payment-expire');
    });

    it('nhận 2 tên worker flash sale (SP5), vẫn chặn tên gần giống', () => {
        expect(schema.validate('flash-sale,flash-sale-metrics').error).toBeUndefined();
        expect(schema.validate('flash-sale-metric').error?.message).toContain('flash-sale-metric');
    });

    it('nhận tên worker thông báo (SP6), vẫn chặn tên gần giống', () => {
        expect(schema.validate('notification-dispatch').error).toBeUndefined();
        for (const name of ['notification-dispatcher', 'notifications-dispatch', 'notification-email']) {
            expect(schema.validate(name).error?.message).toContain(name);
        }
    });
});

describe('workers-off', () => {
    const original = process.env.NEST_WORKERS_OFF;
    afterEach(() => {
        if (original === undefined) delete process.env.NEST_WORKERS_OFF;
        else process.env.NEST_WORKERS_OFF = original;
    });

    // SP4a: 10 tên trùng internal/platform/worker bên Go. SP4b: thêm 3 cron giao dịch (Go khai ở lát 3/4
    // cùng worker thật) và stock-reservation (chỉ có ở Nest tới SP5). SP5: bộ xử lý và phần đo đạc flash sale.
    // SP6: consumer thông báo.
    it('17 tên: 10 của SP4a + 4 worker giao dịch của SP4b + 2 của SP5 + 1 của SP6', () => {
        expect([...WORKER_NAMES].sort()).toEqual(
            [
                'notification-dispatch',
                'flash-sale',
                'flash-sale-metrics',
                'order-auto-complete',
                'order-expiry',
                'payment-expiry',
                'stock-reservation',
                'file-gc',
                'idempotency-cleanup',
                'outbox-cleanup',
                'outbox-publisher',
                'product-view',
                'review-aggregation',
                'search-category-moved',
                'search-log-partition',
                'search-popular',
                'search-sync',
            ].sort(),
        );
    });

    it('parseWorkerList cắt khoảng trắng, bỏ phần tử rỗng', () => {
        expect(parseWorkerList(undefined)).toEqual([]);
        expect(parseWorkerList(' , ,')).toEqual([]);
        expect(parseWorkerList(' outbox-publisher , file-gc,')).toEqual(['outbox-publisher', 'file-gc']);
    });

    it('isWorkerOff đọc env một lần: đổi env sau lần gọi đầu không có tác dụng', () => {
        jest.isolateModules(() => {
            process.env.NEST_WORKERS_OFF = 'file-gc';
            const { isWorkerOff } = jest.requireActual<typeof import('./workers-off')>('./workers-off');
            expect(isWorkerOff('file-gc')).toBe(true);
            expect(isWorkerOff('outbox-publisher')).toBe(false);

            process.env.NEST_WORKERS_OFF = 'outbox-publisher';
            expect(isWorkerOff('file-gc')).toBe(true);
            expect(isWorkerOff('outbox-publisher')).toBe(false);
        });
    });

    it('env vắng hoặc rỗng ⇒ không worker nào tắt', () => {
        for (const value of [undefined, '']) {
            jest.isolateModules(() => {
                if (value === undefined) delete process.env.NEST_WORKERS_OFF;
                else process.env.NEST_WORKERS_OFF = value;
                const { isWorkerOff } = jest.requireActual<typeof import('./workers-off')>('./workers-off');
                for (const name of WORKER_NAMES) expect(isWorkerOff(name)).toBe(false);
            });
        }
    });
});
