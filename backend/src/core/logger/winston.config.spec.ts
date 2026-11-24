import * as winston from 'winston';

const constructed: Record<string, unknown>[] = [];

jest.mock('./bounded-elasticsearch.transport', () => {
    // Transport giả: không mở kết nối mạng khi test cấu hình.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { transports } = require('winston') as typeof import('winston');
    class FakeBounded extends transports.Console {
        constructor(opts: Record<string, unknown>) {
            super({ silent: true });
            constructed.push(opts);
        }
    }
    return { BoundedElasticsearchTransport: FakeBounded, flatLogTransformer: jest.fn() };
});

import { APP_LOG_DATA_STREAM, buildTransports, DEFAULT_ES_BUFFER_LIMIT } from './winston.config';

describe('buildTransports', () => {
    beforeEach(() => {
        constructed.length = 0;
    });

    it('production không có Elasticsearch: chỉ ghi stdout', () => {
        const transports = buildTransports({ NODE_ENV: 'production' });
        expect(transports).toHaveLength(1);
        expect(transports[0]).toBeInstanceOf(winston.transports.Console);
        expect(transports.some((t) => t instanceof winston.transports.File)).toBe(false);
    });

    it('có LOG_ELASTICSEARCH_URL: thêm transport có trần, ghi vào data stream Grafana đọc', () => {
        const transports = buildTransports({ NODE_ENV: 'production', LOG_ELASTICSEARCH_URL: 'http://es:9200' });
        expect(transports).toHaveLength(2);
        expect(constructed[0]).toMatchObject({
            index: APP_LOG_DATA_STREAM,
            dataStream: true,
            bufferLimit: DEFAULT_ES_BUFFER_LIMIT,
            clientOpts: { node: 'http://es:9200' },
        });
        expect(APP_LOG_DATA_STREAM).toMatch(/^logs-flash-sale-/); // khớp pattern datasource Grafana
    });

    it.each([
        ['2000', 2000],
        ['0', DEFAULT_ES_BUFFER_LIMIT],
        ['abc', DEFAULT_ES_BUFFER_LIMIT],
    ])('LOG_ES_BUFFER_LIMIT=%p → %p', (raw, expected) => {
        buildTransports({ LOG_ELASTICSEARCH_URL: 'http://es:9200', LOG_ES_BUFFER_LIMIT: raw });
        expect(constructed[0].bufferLimit).toBe(expected);
    });
});
