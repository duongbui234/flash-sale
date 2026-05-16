import { Inject, Injectable, Logger, BadRequestException } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { ELASTICSEARCH_CLIENT } from './elasticsearch-client.provider';
import {
    PRODUCT_INDEX_SETTINGS,
    PRODUCT_INDEX_MAPPINGS,
    buildIndexName,
    generateIndexVersion,
} from './product-index.config';
import { SEARCH_INDEX_ALIAS, SEARCH_INDEX_PREFIX } from '../constants/search-events';

export interface ReindexResult {
    newIndex: string;
    oldIndices: string[];
    docsCopied: number;
    durationMs: number;
}

@Injectable()
export class ProductIndexMigrator {
    private readonly logger = new Logger(ProductIndexMigrator.name);

    constructor(@Inject(ELASTICSEARCH_CLIENT) private readonly es: Client) {}

    async reindex(targetVersion?: string): Promise<ReindexResult> {
        const start = Date.now();

        const version = targetVersion ?? generateIndexVersion();
        const newIndex = buildIndexName(version);

        const existingAlias = await this.es.indices.getAlias({ name: SEARCH_INDEX_ALIAS }, { ignore: [404] });
        const oldIndices = Object.keys(existingAlias ?? {});

        if (oldIndices.includes(newIndex)) {
            throw new BadRequestException(`Index ${newIndex} already exists`);
        }

        this.logger.log(`Creating new index '${newIndex}'`);
        await this.es.indices.create({
            index: newIndex,
            // `as const` consts → readonly literal; ES SDK accept mutable types.
            settings: PRODUCT_INDEX_SETTINGS as never,
            mappings: PRODUCT_INDEX_MAPPINGS,
        });

        let docsCopied = 0;
        if (oldIndices.length > 0) {
            this.logger.log(`Reindex ${oldIndices.join(',')} → ${newIndex}`);
            const result = await this.es.reindex(
                {
                    source: { index: oldIndices, size: 500 },
                    dest: { index: newIndex },
                    refresh: true,
                    wait_for_completion: true,
                },
                { requestTimeout: 60000 },
            );
            docsCopied = (result.total as number) ?? 0;
            this.logger.log(`Reindex copied ${docsCopied} docs`);
        }

        const actions: Array<Record<string, unknown>> = [];
        for (const oldIdx of oldIndices) {
            actions.push({ remove: { index: oldIdx, alias: SEARCH_INDEX_ALIAS } });
        }
        actions.push({ add: { index: newIndex, alias: SEARCH_INDEX_ALIAS } });

        await this.es.indices.updateAliases({ actions });
        this.logger.log(`Alias swapped to '${newIndex}'`);

        return {
            newIndex,
            oldIndices,
            docsCopied,
            durationMs: Date.now() - start,
        };
    }

    async cleanupOldIndices(retentionDays: number): Promise<string[]> {
        const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
        const allIndices = await this.es.cat.indices({
            format: 'json',
            index: `${SEARCH_INDEX_PREFIX}*`,
        });

        const currentAlias = await this.es.indices.getAlias({ name: SEARCH_INDEX_ALIAS }, { ignore: [404] });
        const activeIndices = new Set(Object.keys(currentAlias ?? {}));

        const deleted: string[] = [];
        for (const meta of allIndices) {
            const name = meta.index!;
            if (activeIndices.has(name)) continue;
            const created = Number(meta['creation.date'] ?? 0);
            if (created > 0 && created < cutoff) {
                await this.es.indices.delete({ index: name });
                deleted.push(name);
                this.logger.log(`Deleted old index '${name}'`);
            }
        }
        return deleted;
    }
}
