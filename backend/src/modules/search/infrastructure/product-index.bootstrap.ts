import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { ELASTICSEARCH_CLIENT } from './elasticsearch-client.provider';
import {
    PRODUCT_INDEX_SETTINGS,
    PRODUCT_INDEX_MAPPINGS,
    buildIndexName,
    generateIndexVersion,
} from './product-index.config';
import { SEARCH_INDEX_ALIAS } from '../constants/search-events';

@Injectable()
export class ProductIndexBootstrap implements OnApplicationBootstrap {
    private readonly logger = new Logger(ProductIndexBootstrap.name);

    constructor(@Inject(ELASTICSEARCH_CLIENT) private readonly es: Client) {}

    async onApplicationBootstrap(): Promise<void> {
        try {
            const aliasExists = await this.es.indices.existsAlias({ name: SEARCH_INDEX_ALIAS });
            if (aliasExists) {
                this.logger.log(`Alias '${SEARCH_INDEX_ALIAS}' already exists, skipping bootstrap`);
                return;
            }
            await this.createInitialIndex();
        } catch (err) {
            this.logger.error('Failed to bootstrap product index', err);
            // Do NOT throw — app should still start so admins can fix
        }
    }

    async createInitialIndex(): Promise<string> {
        const version = generateIndexVersion();
        const indexName = buildIndexName(version);

        this.logger.log(`Creating index '${indexName}' with alias '${SEARCH_INDEX_ALIAS}'`);

        await this.es.indices.create({
            index: indexName,
            // `as const` consts → readonly literal; ES SDK accept mutable types.
            settings: PRODUCT_INDEX_SETTINGS as never,
            mappings: PRODUCT_INDEX_MAPPINGS,
            aliases: { [SEARCH_INDEX_ALIAS]: {} },
        });

        this.logger.log(`Index '${indexName}' created and aliased as '${SEARCH_INDEX_ALIAS}'`);
        return indexName;
    }
}
