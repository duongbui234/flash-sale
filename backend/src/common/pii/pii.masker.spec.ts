import { Writable } from 'stream';
import * as winston from 'winston';
import { CIRCULAR_PLACEHOLDER, maskEmailsInText, maskPiiDeep } from './pii.masker';
import { piiFormat } from './winston-pii.format';

const LEVEL = Symbol.for('level');

describe('maskPiiDeep', () => {
    it('che field PII theo tên và giữ khóa Symbol (level của winston)', () => {
        const info = { [LEVEL]: 'info', level: 'info', message: 'login', email: 'an.nguyen@example.com', token: 'abc' };
        const out = maskPiiDeep(info);
        expect(out.email).toBe('an***@example.com');
        expect(out.token).toBe('********');
        expect(out[LEVEL]).toBe('info');
    });

    it('che email nằm trong chuỗi message', () => {
        const out = maskPiiDeep({ message: 'gửi mail tới an.nguyen@example.com thất bại', note: ['b@shop.vn'] });
        expect(out.message).toBe('gửi mail tới an***@example.com thất bại');
        expect(out.note).toEqual(['b***@shop.vn']);
    });

    it('giữ name, message, stack của Error thay vì thành {}', () => {
        const err = Object.assign(new Error('không gửi được tới an.nguyen@example.com'), { code: 'ECONNRESET' });
        const out = maskPiiDeep({ err }) as unknown as { err: Record<string, unknown> };
        expect(out.err.name).toBe('Error');
        expect(out.err.message).toBe('không gửi được tới an***@example.com');
        expect(out.err.code).toBe('ECONNRESET');
        expect(String(out.err.stack)).toContain('an***@example.com');
        expect(String(out.err.stack)).not.toContain('an.nguyen@');
    });

    it('cắt vòng tham chiếu thay vì tràn stack', () => {
        const order: Record<string, unknown> = { id: 'o-1', items: [] as unknown[] };
        order.self = order;
        (order.items as unknown[]).push(order);
        const out = maskPiiDeep({ order });
        expect(out.order.id).toBe('o-1');
        expect(out.order.self).toBe(CIRCULAR_PLACEHOLDER);
        expect(out.order.items).toEqual([CIRCULAR_PLACEHOLDER]);
    });

    it('object dùng chung ở hai nhánh (không vòng) được che ở cả hai nơi', () => {
        const user = { id: 'u-1', email: 'an.nguyen@example.com' };
        const out = maskPiiDeep({ buyer: user, payer: user, list: [user, user] });
        expect(out.buyer).toEqual({ id: 'u-1', email: 'an***@example.com' });
        expect(out.payer).toEqual({ id: 'u-1', email: 'an***@example.com' });
        expect(out.list).toEqual([out.buyer, out.buyer]);
    });

    it('không đụng vào input, giữ nguyên Date và giá trị nguyên thủy', () => {
        const at = new Date('2026-11-24T00:00:00Z');
        const input = { email: 'an.nguyen@example.com', at, n: 1, ok: true, none: null };
        const out = maskPiiDeep(input);
        expect(input.email).toBe('an.nguyen@example.com');
        expect(out.at).toBe(at);
        expect(out).toMatchObject({ n: 1, ok: true, none: null });
    });

    it('maskEmailsInText để nguyên chuỗi không có email', () => {
        expect(maskEmailsInText('SKU-A hết hàng @ 20:00')).toBe('SKU-A hết hàng @ 20:00');
    });
});

describe('piiFormat trong winston thật', () => {
    function capture(level = 'info') {
        const lines: string[] = [];
        const stream = new Writable({
            write(chunk: Buffer, _enc, cb) {
                lines.push(chunk.toString().trim());
                cb();
            },
        });
        const logger = winston.createLogger({
            level,
            transports: [
                new winston.transports.Stream({
                    stream,
                    format: winston.format.combine(piiFormat(), winston.format.json()),
                }),
            ],
        });
        return { logger, lines };
    }

    it('bốn trường hợp: field PII, email trong message, Error, vòng tham chiếu', () => {
        const { logger, lines } = capture();
        const cyclic: Record<string, unknown> = { id: 'o-1' };
        cyclic.self = cyclic;

        logger.info('login', { email: 'an.nguyen@example.com', token: 'abc' });
        logger.warn('gửi mail tới an.nguyen@example.com thất bại');
        logger.error('lưu đơn lỗi', { err: new Error('timeout') });
        expect(() => logger.info('đơn mới', { order: cyclic })).not.toThrow();

        const parsed = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
        expect(parsed[0]).toMatchObject({ email: 'an***@example.com', token: '********' });
        expect(parsed[1].message).toBe('gửi mail tới an***@example.com thất bại');
        expect(parsed[2].err).toMatchObject({ name: 'Error', message: 'timeout' });
        expect(parsed[3].order).toEqual({ id: 'o-1', self: CIRCULAR_PLACEHOLDER });
    });

    it('Console transport vẫn đọc được level sau khi che: error đi ra stderr', () => {
        const transport = new winston.transports.Console({
            stderrLevels: ['error'],
            forceConsole: true,
            format: winston.format.combine(piiFormat(), winston.format.json()),
        });
        const spied = transport as unknown as { _consoleError: () => void; _consoleLog: () => void };
        const toStderr = jest.spyOn(spied, '_consoleError').mockImplementation(() => undefined);
        const toStdout = jest.spyOn(spied, '_consoleLog').mockImplementation(() => undefined);

        winston.createLogger({ transports: [transport] }).error('boom');

        expect(toStderr).toHaveBeenCalledTimes(1);
        expect(toStdout).not.toHaveBeenCalled();
    });
});
