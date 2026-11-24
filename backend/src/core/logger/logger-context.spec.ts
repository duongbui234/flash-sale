import { Writable } from 'stream';
import * as winston from 'winston';
import { WinstonLogger } from 'nest-winston';
import { requestContextMeta, resolveLogLevel } from './logger-context';
import { RequestContext } from 'src/common/middleware/request-context';

function captureLogger() {
    const lines: Record<string, unknown>[] = [];
    const stream = new Writable({
        write(chunk: Buffer, _enc, cb) {
            lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
            cb();
        },
    });
    const logger = winston.createLogger({
        level: 'debug',
        defaultMeta: requestContextMeta,
        transports: [new winston.transports.Stream({ stream, format: winston.format.json() })],
    });
    return { logger, lines };
}

const ctx = (correlationId: string) => ({ correlationId, ip: '1.1.1.1', userAgent: 'jest', startTime: 0 });

describe('resolveLogLevel', () => {
    it.each([
        [undefined, 'info'],
        ['', 'info'],
        ['debug', 'debug'],
        [' WARN ', 'warn'],
        ['loud', 'info'],
    ])('LOG_LEVEL=%p → %p', (raw, expected) => {
        expect(resolveLogLevel(raw)).toBe(expected);
    });
});

describe('requestContextMeta', () => {
    it('mọi dòng ghi trong request tự có correlationId, kể cả qua Nest Logger', async () => {
        const { logger, lines } = captureLogger();
        const nest = new WinstonLogger(logger);

        await new Promise<void>((resolve) => {
            RequestContext.run(ctx('req-a'), () => {
                void (async () => {
                    await Promise.resolve();
                    nest.log('giữ kho xong', 'StockService');
                    logger.warn('chuỗi thường');
                    resolve();
                })();
            });
        });

        expect(lines[0]).toMatchObject({ message: 'giữ kho xong', context: 'StockService', correlationId: 'req-a' });
        expect(lines[1]).toMatchObject({ message: 'chuỗi thường', correlationId: 'req-a' });
    });

    it('hai request xen kẽ không lẫn mã của nhau', async () => {
        const { logger, lines } = captureLogger();
        const step = (id: string, delay: number) =>
            new Promise<void>((resolve) => {
                RequestContext.run(ctx(id), () => {
                    setTimeout(() => {
                        logger.info(`bước của ${id}`);
                        resolve();
                    }, delay);
                });
            });

        await Promise.all([step('req-slow', 5), step('req-fast', 1)]);

        expect(lines.map((l) => [l.message, l.correlationId])).toEqual([
            ['bước của req-fast', 'req-fast'],
            ['bước của req-slow', 'req-slow'],
        ]);
    });

    it('meta truyền tay thắng mã trong ngữ cảnh; ngoài request thì không có trường', () => {
        const { logger, lines } = captureLogger();

        RequestContext.run(ctx('req-ctx'), () => {
            logger.info('consumer', { correlationId: 'from-message' });
        });
        logger.info('lúc khởi động');

        expect(lines[0].correlationId).toBe('from-message');
        expect(lines[1]).not.toHaveProperty('correlationId');
    });
});
