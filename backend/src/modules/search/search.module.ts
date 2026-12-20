import { Module } from '@nestjs/common';
import { OutboxModule } from '@modules/outbox/outbox.module';
import { ProductViewModule } from '@modules/product-view/product-view.module';
import { elasticsearchClientProvider } from './infrastructure/elasticsearch-client.provider';
import { ElasticsearchHealthIndicator } from './infrastructure/elasticsearch.health';
import { ProductIndexBootstrap } from './infrastructure/product-index.bootstrap';
import { ProductIndexMigrator } from './infrastructure/product-index.migrator';
import { SearchCircuitBreaker } from './infrastructure/search-circuit-breaker';
import { SearchAdminController } from './controllers/search-admin.controller';
import { SearchController } from './controllers/search.controller';
import { SearchMetrics } from './metrics/search-metrics';
import { SearchSyncService } from './services/search-sync.service';
import { SearchBackfillService } from './services/search-backfill.service';
import { SearchDlqService } from './services/search-dlq.service';
import { SearchService } from './services/search.service';
import { SearchSuggestService } from './services/search-suggest.service';
import { SearchPopularService } from './services/search-popular.service';
import { SearchFallbackService } from './services/search-fallback.service';
import { SearchCacheService } from './services/search-cache.service';
import { SearchLogService } from './services/search-log.service';
import { SearchLogPartitionService } from './services/search-log-partition.service';
import { SearchSyncConsumer } from './consumers/search-sync.consumer';
import { SearchCategoryMovedConsumer } from './consumers/search-category-moved.consumer';
import { isWorkerOff } from 'src/common/workers-off';

// MessagingModule là @Global() → AmqpConnection + ProcessedEventService inject sẵn,
// không cần import. RedisModule + PrismaModule cũng @Global() — SuggestService /
// PopularService inject RedisService/PrismaService trực tiếp không cần khai báo imports.
//
// Phase 11:
//   - Slice 3: Sync pipeline (consumer + DLQ + backfill).
//   - Slice 4: Read-path (SearchService + SuggestService + PopularService + SearchController).
//   - Slice 7: Analytics (SearchLogService fire-and-forget + SearchLogPartitionService monthly cron).
//
// NEST_WORKERS_OFF: search-sync / search-category-moved ⇒ consumer tương ứng bị loại khỏi providers.
@Module({
    imports: [ProductViewModule, OutboxModule],
    controllers: [SearchAdminController, SearchController],
    providers: [
        elasticsearchClientProvider,
        ElasticsearchHealthIndicator,
        ProductIndexBootstrap,
        ProductIndexMigrator,
        SearchCircuitBreaker,
        SearchSyncService,
        SearchBackfillService,
        SearchDlqService,
        ...(isWorkerOff('search-sync') ? [] : [SearchSyncConsumer]),
        ...(isWorkerOff('search-category-moved') ? [] : [SearchCategoryMovedConsumer]),
        SearchService,
        SearchSuggestService,
        SearchPopularService,
        SearchFallbackService,
        SearchCacheService,
        SearchLogService,
        SearchLogPartitionService,
        SearchMetrics,
    ],
    exports: [
        elasticsearchClientProvider,
        ElasticsearchHealthIndicator,
        ProductIndexBootstrap,
        ProductIndexMigrator,
        SearchSyncService,
    ],
})
export class SearchModule {}
