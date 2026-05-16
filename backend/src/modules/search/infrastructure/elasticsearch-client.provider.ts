import { Client } from '@elastic/elasticsearch';
import { ConfigService } from '@nestjs/config';
import { Logger, Provider } from '@nestjs/common';

// Token injection cho ES Client — dùng Symbol để tránh string collision
export const ELASTICSEARCH_CLIENT = Symbol('ELASTICSEARCH_CLIENT');

export const elasticsearchClientProvider: Provider = {
    provide: ELASTICSEARCH_CLIENT,
    inject: [ConfigService],
    useFactory: (config: ConfigService): Client => {
        const logger = new Logger('ElasticsearchClient');
        const node = config.getOrThrow<string>('ELASTICSEARCH_NODE');
        const requestTimeout = config.getOrThrow<number>('ELASTICSEARCH_REQUEST_TIMEOUT_MS');
        const maxRetries = config.getOrThrow<number>('ELASTICSEARCH_MAX_RETRIES');

        const client = new Client({
            node,
            requestTimeout,
            maxRetries,
            compression: true,
        });

        logger.log(`Elasticsearch client initialized: ${node}`);
        return client;
    },
};
