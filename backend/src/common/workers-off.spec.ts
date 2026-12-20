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
});

describe('workers-off', () => {
    const original = process.env.NEST_WORKERS_OFF;
    afterEach(() => {
        if (original === undefined) delete process.env.NEST_WORKERS_OFF;
        else process.env.NEST_WORKERS_OFF = original;
    });

    it('10 tên trùng khớp internal/platform/worker bên Go', () => {
        expect([...WORKER_NAMES].sort()).toEqual(
            [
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
