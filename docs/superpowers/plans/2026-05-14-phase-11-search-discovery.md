# Phase 11 — Search & Discovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build production-grade Elasticsearch-backed search with Outbox-RabbitMQ sync, Vietnamese ICU analyzer, function_score ranking, faceted aggregations, Postgres FTS fallback via circuit breaker, Redis caching, Shopee-style frontend UX (global sticky search + hybrid autocomplete + URL state + infinite scroll + mobile drawer).

**Architecture:** New module `backend/src/modules/search/`. Sync via Outbox events (`search.product.upserted/deleted`, payload `{productId}` only) → existing OutboxRelay → RabbitMQ `search.events` exchange → `SearchSyncConsumer` (Redis SETNX idempotency, read ProductDetailView, PUT ES). Read path: `SearchController` → cache check → CircuitBreaker(ES query / Postgres FTS fallback) → hydrate. ES index uses alias `products` → physical `products_v1_<date>` for zero-downtime reindex. Frontend new module `frontend/src/modules/search/`.

**Tech Stack:** NestJS 11, Elasticsearch 8 + ICU plugin, `@elastic/elasticsearch`, `@golevelup/nestjs-rabbitmq` (existing), Prisma multi-schema PostgreSQL 16 + tsvector/GIN, Redis 7 + ioredis (existing), `prom-client`, `opossum` (circuit breaker), Next.js 16 App Router, TanStack Query v5, Zustand.

**Spec:** [docs/superpowers/specs/2026-05-14-phase-11-search-discovery-design.md](../specs/2026-05-14-phase-11-search-discovery-design.md)

**Verification policy:** No Jest. Mỗi slice gate trên `tsc --noEmit` + smoke scripts + manual UI exercise. Migration audit qua skill `audit-migration` trước apply.

**Commit policy:** **USER REVIEW REQUIRED — KHÔNG auto-commit code.** Plan ghi commit step ở cuối mỗi slice nhưng subagent driver phải SKIP commit, để user review code rồi tự commit. Spec + plan đã commit (markdown only).

**Branch:** `phase-11-search-discovery` (rebased on `phase-5.6-product-view` — Phase 11 depends on Phase 5.6's ProductDetailView).

---

## File Structure

**Backend — new files**

```
backend/prisma/models/search/
├── outbox-event.prisma                    # KHÔNG sửa — đã có; chỉ add eventType constant
└── search-log.prisma                      # NEW: SearchLog model + partition + indexes

backend/prisma/migrations/<ts>_phase_11_search_log/
└── migration.sql                          # CREATE TABLE search_log + partition + GIN tsvector

backend/prisma/migrations/<ts>_phase_11_product_view_tsvector/
└── migration.sql                          # ALTER product_detail_view ADD search_vector + GIN

backend/src/modules/search/
├── search.module.ts                       # @Module: ES client, Redis, RabbitMQ consumer
├── controllers/
│   ├── search.controller.ts               # GET /search, /search/suggest, /search/popular
│   └── search-admin.controller.ts         # POST /admin/search/reindex, /dlq/replay
├── services/
│   ├── search.service.ts                  # main search + facets + cache wrap
│   ├── search-suggest.service.ts          # autocomplete hybrid
│   ├── search-sync.service.ts             # ES indexing logic (consumer calls this)
│   ├── search-log.service.ts              # write search_log fire-and-forget
│   ├── search-fallback.service.ts         # Postgres FTS fallback
│   ├── search-popular.service.ts          # daily cron aggregator
│   └── search-cache.service.ts            # Redis cache + stampede prevention
├── consumers/
│   └── search-sync.consumer.ts            # @RabbitSubscribe search.product.*
├── infrastructure/
│   ├── elasticsearch-client.provider.ts   # ES client factory + health check
│   ├── elasticsearch.health.ts            # Terminus indicator
│   ├── product-index.config.ts            # mapping JSON + settings
│   ├── product-index.bootstrap.ts         # startup: ensure alias+index exist
│   ├── product-index.migrator.ts          # zero-downtime reindex
│   ├── search-circuit-breaker.ts          # opossum wrapper
│   └── search-rate-limit.guard.ts         # custom RateLimit overrides for search endpoints
├── dto/
│   ├── search-query.dto.ts                # validation + sanitization
│   ├── search-suggest.dto.ts
│   ├── search-result.dto.ts               # response shape
│   ├── facet.dto.ts
│   └── reindex.dto.ts
├── domain/
│   ├── search-document.ts                 # ES doc shape + toSearchDocument()
│   ├── ranking-strategy.ts                # function_score config builder
│   └── filter-builder.ts                  # bool query filter composer
├── constants/
│   └── search-events.ts                   # exchange/routing key/eventType constants
└── metrics/
    └── search-metrics.ts                  # prom-client Counter/Histogram instances

backend/src/modules/product/
└── product.service.ts                     # MODIFY: emit search.product.upserted/deleted outbox events

backend/scripts/phase11-smoke/
├── 01-index-bootstrap.ts
├── 02-bulk-backfill.ts
├── 03-sync-event.ts
├── 04-search-basic.ts
├── 05-search-facets.ts
├── 06-search-vietnamese.ts
├── 07-autocomplete.ts
├── 08-typo-fuzzy.ts
├── 09-circuit-breaker.ts
├── 10-rate-limit.ts
├── 11-reindex-zero-downtime.ts
└── 12-dlq-replay.ts

docker-compose.yml                          # MODIFY: add elasticsearch + kibana services
```

**Frontend — new files**

```
frontend/src/modules/search/
├── components/
│   ├── SearchBar.tsx                      # global header sticky
│   ├── SearchAutocomplete.tsx             # hybrid dropdown
│   ├── SearchPage.tsx                     # /search?q=... layout
│   ├── SearchFiltersSidebar.tsx           # facets sidebar
│   ├── SearchFilterChips.tsx              # active filters bar
│   ├── SearchResultCard.tsx               # product card with highlight
│   ├── SearchResultsGrid.tsx              # virtualized grid + infinite scroll
│   ├── SearchEmptyState.tsx               # did-you-mean + popular
│   ├── SearchDegradedBanner.tsx           # ES-down banner
│   ├── SearchSkeleton.tsx                 # loading skeleton
│   ├── SearchMobileFilterDrawer.tsx       # mobile drawer pattern
│   └── PopularSearchesWidget.tsx          # homepage widget
├── hooks/
│   ├── useSearchQuery.ts                  # TanStack infinite query
│   ├── useSearchSuggest.ts                # debounce + abort
│   ├── useSearchUrlState.ts               # URL ↔ filter state sync
│   ├── useInfiniteSearch.ts               # cursor pagination
│   └── usePopularSearches.ts
├── services/
│   └── searchService.ts                   # API client
├── types/
│   └── search.types.ts
└── index.ts                               # barrel

frontend/src/app/search/
└── page.tsx                               # /search route

frontend/src/components/layouts/
└── Header.tsx                             # MODIFY: mount SearchBar
```

---

## Slice 1 — Elasticsearch Infrastructure

**Goal:** Spin up ES + Kibana via docker-compose, install `@elastic/elasticsearch` client, expose health check. After this slice you can curl `GET http://localhost:9200/_cluster/health` and `localhost:5601` opens Kibana.

### Task 1.1: Add Elasticsearch + Kibana to docker-compose

**Files:**
- Modify: `docker-compose.yml`

- [ ] **Step 1.1.1:** Open `docker-compose.yml`, locate the `services:` block. Add 2 new services + 1 volume:

```yaml
  elasticsearch:
    image: docker.elastic.co/elasticsearch/elasticsearch:8.13.4
    container_name: fs-elasticsearch
    environment:
      - node.name=fs-es01
      - cluster.name=fs-search-cluster
      - discovery.type=single-node
      - bootstrap.memory_lock=true
      - xpack.security.enabled=false
      - xpack.security.http.ssl.enabled=false
      - "ES_JAVA_OPTS=-Xms1g -Xmx1g"
      - "ingest.geoip.downloader.enabled=false"
    ulimits:
      memlock:
        soft: -1
        hard: -1
    volumes:
      - es_data:/usr/share/elasticsearch/data
    ports:
      - "9200:9200"
    healthcheck:
      test: ["CMD-SHELL", "curl -fs http://localhost:9200/_cluster/health || exit 1"]
      interval: 10s
      timeout: 5s
      retries: 12
    networks:
      - flash-sale-net

  kibana:
    image: docker.elastic.co/kibana/kibana:8.13.4
    container_name: fs-kibana
    depends_on:
      elasticsearch:
        condition: service_healthy
    environment:
      - ELASTICSEARCH_HOSTS=http://elasticsearch:9200
      - SERVER_PUBLICBASEURL=http://localhost:5601
    ports:
      - "5601:5601"
    networks:
      - flash-sale-net
```

Add to `volumes:` section at bottom:
```yaml
  es_data:
```

- [ ] **Step 1.1.2:** Install ICU analyzer plugin into the running ES container. Edit the elasticsearch service to use a custom build:

```yaml
  elasticsearch:
    build:
      context: ./docker/elasticsearch
      dockerfile: Dockerfile
    container_name: fs-elasticsearch
    # ... rest as above (remove `image:` line)
```

Create `docker/elasticsearch/Dockerfile`:

```dockerfile
FROM docker.elastic.co/elasticsearch/elasticsearch:8.13.4

RUN bin/elasticsearch-plugin install --batch analysis-icu
```

- [ ] **Step 1.1.3:** Bring up ES + Kibana:

```bash
docker compose up -d elasticsearch kibana
```

Wait ~30s, then verify:

```bash
curl -s http://localhost:9200/_cluster/health | jq
```

Expected output: `"status": "green"` or `"yellow"` (single node).

```bash
curl -s http://localhost:9200/_cat/plugins
```

Expected: line containing `analysis-icu`.

Open browser `http://localhost:5601` — Kibana welcome page.

- [ ] **Step 1.1.4:** Commit (manual — user reviews first):

```bash
# DO NOT auto-commit. User will review.
git status
git diff docker-compose.yml docker/elasticsearch/Dockerfile
```

### Task 1.2: Install Elasticsearch client + create module skeleton

**Files:**
- Modify: `backend/package.json`
- Create: `backend/src/modules/search/search.module.ts`
- Create: `backend/src/modules/search/infrastructure/elasticsearch-client.provider.ts`

- [ ] **Step 1.2.1:** Install dependencies:

```bash
cd backend
pnpm add @elastic/elasticsearch@8.13 opossum@8
pnpm add -D @types/opossum
```

- [ ] **Step 1.2.2:** Add env vars to `.env.example` and Joi schema (`backend/src/core/config/env.validation.ts`):

```typescript
// In Joi schema, add:
ELASTICSEARCH_NODE: Joi.string().uri().default('http://localhost:9200'),
ELASTICSEARCH_REQUEST_TIMEOUT_MS: Joi.number().integer().min(500).default(3000),
ELASTICSEARCH_MAX_RETRIES: Joi.number().integer().min(0).default(2),
```

Add to `.env.example`:
```
ELASTICSEARCH_NODE=http://localhost:9200
ELASTICSEARCH_REQUEST_TIMEOUT_MS=3000
ELASTICSEARCH_MAX_RETRIES=2
```

- [ ] **Step 1.2.3:** Create ES client provider `backend/src/modules/search/infrastructure/elasticsearch-client.provider.ts`:

```typescript
import { Client } from '@elastic/elasticsearch';
import { ConfigService } from '@nestjs/config';
import { Logger, Provider } from '@nestjs/common';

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
```

- [ ] **Step 1.2.4:** Create `backend/src/modules/search/search.module.ts`:

```typescript
import { Module } from '@nestjs/common';
import { elasticsearchClientProvider } from './infrastructure/elasticsearch-client.provider';

@Module({
  providers: [elasticsearchClientProvider],
  exports: [elasticsearchClientProvider],
})
export class SearchModule {}
```

- [ ] **Step 1.2.5:** Register `SearchModule` in `backend/src/app.module.ts`:

Add to imports array:
```typescript
import { SearchModule } from './modules/search/search.module';

// ... in @Module imports
SearchModule,
```

- [ ] **Step 1.2.6:** Verify TypeScript:

```bash
cd backend && pnpm exec tsc --noEmit
```

Expected: no errors.

### Task 1.3: ES health check (Terminus)

**Files:**
- Create: `backend/src/modules/search/infrastructure/elasticsearch.health.ts`
- Modify: `backend/src/modules/health/health.controller.ts` (or wherever health endpoint lives)

- [ ] **Step 1.3.1:** Locate existing health controller:

```bash
grep -rn "TerminusModule\|@nestjs/terminus\|HealthCheckService" backend/src --include="*.ts" -l
```

If no Terminus, add it:
```bash
cd backend && pnpm add @nestjs/terminus
```

- [ ] **Step 1.3.2:** Create `backend/src/modules/search/infrastructure/elasticsearch.health.ts`:

```typescript
import { Inject, Injectable } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { HealthIndicator, HealthIndicatorResult, HealthCheckError } from '@nestjs/terminus';
import { ELASTICSEARCH_CLIENT } from './elasticsearch-client.provider';

@Injectable()
export class ElasticsearchHealthIndicator extends HealthIndicator {
  constructor(@Inject(ELASTICSEARCH_CLIENT) private readonly client: Client) {
    super();
  }

  async isHealthy(key = 'elasticsearch'): Promise<HealthIndicatorResult> {
    try {
      const health = await this.client.cluster.health({}, { requestTimeout: 1500 });
      const isUp = ['green', 'yellow'].includes(health.status);
      const result = this.getStatus(key, isUp, { status: health.status });
      if (!isUp) {
        throw new HealthCheckError('Elasticsearch unhealthy', result);
      }
      return result;
    } catch (err) {
      throw new HealthCheckError(
        'Elasticsearch check failed',
        this.getStatus(key, false, { message: (err as Error).message }),
      );
    }
  }
}
```

- [ ] **Step 1.3.3:** Export `ElasticsearchHealthIndicator` from `SearchModule`:

```typescript
import { ElasticsearchHealthIndicator } from './infrastructure/elasticsearch.health';

@Module({
  providers: [elasticsearchClientProvider, ElasticsearchHealthIndicator],
  exports: [elasticsearchClientProvider, ElasticsearchHealthIndicator],
})
export class SearchModule {}
```

- [ ] **Step 1.3.4:** Wire indicator into health controller. Open existing health controller (e.g. `backend/src/modules/health/health.controller.ts`):

```typescript
import { ElasticsearchHealthIndicator } from '../search/infrastructure/elasticsearch.health';

// Constructor inject:
constructor(
  // ... existing
  private readonly esIndicator: ElasticsearchHealthIndicator,
) {}

// In check() method, add:
() => this.esIndicator.isHealthy('elasticsearch'),
```

Also ensure `SearchModule` imported in `HealthModule` (or wherever health controller is registered).

- [ ] **Step 1.3.5:** Verify TS + manual test:

```bash
cd backend && pnpm exec tsc --noEmit
pnpm start:dev
# In another terminal:
curl -s http://localhost:8000/health | jq
```

Expected: `"elasticsearch": { "status": "up", "status": "green" }`.

- [ ] **Step 1.3.6:** Test failure mode — stop ES container:

```bash
docker compose stop elasticsearch
sleep 5
curl -s http://localhost:8000/health
docker compose start elasticsearch
```

Expected: `503 Service Unavailable` with `"elasticsearch": { "status": "down" }`.

### Task 1.4: End-of-Slice 1 verification

- [ ] **Step 1.4.1:** Full slice check:

```bash
cd backend && pnpm exec tsc --noEmit
docker compose ps elasticsearch kibana
curl -s http://localhost:9200/_cat/plugins | grep icu
curl -s http://localhost:8000/health | jq '.details.elasticsearch'
open http://localhost:5601
```

All expected ✅:
- tsc no errors
- 2 containers up + healthy
- analysis-icu plugin installed
- health endpoint reports elasticsearch up
- Kibana opens

- [ ] **Step 1.4.2:** SKIP commit — user reviews. Mark slice done in plan checkbox.

---

## Slice 2 — Index Lifecycle (Alias + Zero-Downtime Reindex)

**Goal:** Create physical `products_v1_<date>` index with `vi_analyzer` mapping, expose alias `products`, build IndexBootstrap (startup) + IndexMigrator (reindex) + admin endpoint. After this slice you can call `POST /admin/search/reindex` and inspect via Kibana DevTools.

### Task 2.1: Define product index mapping config

**Files:**
- Create: `backend/src/modules/search/infrastructure/product-index.config.ts`
- Create: `backend/src/modules/search/constants/search-events.ts`

- [ ] **Step 2.1.1:** Create `backend/src/modules/search/constants/search-events.ts`:

```typescript
export const SEARCH_INDEX_ALIAS = 'products';
export const SEARCH_INDEX_PREFIX = 'products_v';

export const SEARCH_EXCHANGE = 'search.events';
export const SEARCH_DLX_EXCHANGE = 'search.events.dlx';
export const SEARCH_QUEUE = 'search.sync.product';
export const SEARCH_DLQ = 'search.sync.product.dlq';
export const SEARCH_MANUAL_REVIEW_QUEUE = 'search.sync.product.manual-review';

export const SEARCH_ROUTING_KEYS = {
  PRODUCT_UPSERTED: 'search.product.upserted',
  PRODUCT_DELETED: 'search.product.deleted',
} as const;

export const SEARCH_EVENT_TYPES = {
  PRODUCT_UPSERTED: 'search.product.upserted',
  PRODUCT_DELETED: 'search.product.deleted',
} as const;
```

- [ ] **Step 2.1.2:** Create `backend/src/modules/search/infrastructure/product-index.config.ts`:

```typescript
export const PRODUCT_INDEX_SETTINGS = {
  number_of_shards: 1,
  number_of_replicas: process.env.NODE_ENV === 'production' ? 1 : 0,
  analysis: {
    analyzer: {
      vi_analyzer: {
        type: 'custom',
        tokenizer: 'icu_tokenizer',
        filter: ['lowercase', 'icu_folding'],
      },
      vi_search_analyzer: {
        type: 'custom',
        tokenizer: 'icu_tokenizer',
        filter: ['lowercase', 'icu_folding'],
      },
      edge_ngram_analyzer: {
        type: 'custom',
        tokenizer: 'edge_ngram_tokenizer',
        filter: ['lowercase', 'icu_folding'],
      },
    },
    tokenizer: {
      edge_ngram_tokenizer: {
        type: 'edge_ngram',
        min_gram: 2,
        max_gram: 20,
        token_chars: ['letter', 'digit'],
      },
    },
  },
} as const;

export const PRODUCT_INDEX_MAPPINGS = {
  dynamic: 'strict',
  properties: {
    productId: { type: 'keyword' },
    shopId: { type: 'keyword' },
    categoryId: { type: 'keyword' },
    categoryPath: { type: 'keyword' },
    name: {
      type: 'text',
      analyzer: 'vi_analyzer',
      search_analyzer: 'vi_search_analyzer',
      fields: {
        autocomplete: { type: 'text', analyzer: 'edge_ngram_analyzer' },
        raw: { type: 'keyword' },
      },
    },
    description: { type: 'text', analyzer: 'vi_analyzer' },
    minPrice: { type: 'long' },
    maxPrice: { type: 'long' },
    avgRating: { type: 'float' },
    reviewCount: { type: 'integer' },
    soldCount: { type: 'integer' },
    status: { type: 'keyword' },
    isFlashSale: { type: 'boolean' },
    isDeleted: { type: 'boolean' },
    thumbnailUrl: { type: 'keyword', index: false },
    slug: { type: 'keyword' },
    skuAttributes: {
      type: 'nested',
      properties: {
        key: { type: 'keyword' },
        value: { type: 'keyword' },
      },
    },
    createdAt: { type: 'date' },
    updatedAt: { type: 'date' },
  },
} as const;

export function buildIndexName(version: string): string {
  return `products_v${version}`;
}

export function generateIndexVersion(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const h = String(now.getUTCHours()).padStart(2, '0');
  const min = String(now.getUTCMinutes()).padStart(2, '0');
  return `1_${y}${m}${d}${h}${min}`;
}
```

- [ ] **Step 2.1.3:** Verify TS:

```bash
cd backend && pnpm exec tsc --noEmit
```

### Task 2.2: IndexBootstrapService (ensure index on startup)

**Files:**
- Create: `backend/src/modules/search/infrastructure/product-index.bootstrap.ts`
- Modify: `backend/src/modules/search/search.module.ts`

- [ ] **Step 2.2.1:** Create `backend/src/modules/search/infrastructure/product-index.bootstrap.ts`:

```typescript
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
      settings: PRODUCT_INDEX_SETTINGS,
      mappings: PRODUCT_INDEX_MAPPINGS as never,
      aliases: { [SEARCH_INDEX_ALIAS]: {} },
    });

    this.logger.log(`Index '${indexName}' created and aliased as '${SEARCH_INDEX_ALIAS}'`);
    return indexName;
  }
}
```

- [ ] **Step 2.2.2:** Register in SearchModule:

```typescript
import { ProductIndexBootstrap } from './infrastructure/product-index.bootstrap';

@Module({
  providers: [
    elasticsearchClientProvider,
    ElasticsearchHealthIndicator,
    ProductIndexBootstrap,
  ],
  exports: [
    elasticsearchClientProvider,
    ElasticsearchHealthIndicator,
    ProductIndexBootstrap,
  ],
})
export class SearchModule {}
```

- [ ] **Step 2.2.3:** Start backend, verify bootstrap log:

```bash
cd backend && pnpm start:dev
# Look for log: "Creating index 'products_v1_<timestamp>' with alias 'products'"
```

Verify via curl:
```bash
curl -s http://localhost:9200/_cat/aliases/products | head
curl -s http://localhost:9200/products/_mapping | jq '.[].mappings.properties.name'
```

Expected: alias points to physical index; name field has `vi_analyzer`.

Restart backend again → should log "Alias 'products' already exists, skipping bootstrap" (idempotent).

### Task 2.3: IndexMigratorService (zero-downtime reindex)

**Files:**
- Create: `backend/src/modules/search/infrastructure/product-index.migrator.ts`
- Modify: `backend/src/modules/search/search.module.ts`

- [ ] **Step 2.3.1:** Create `backend/src/modules/search/infrastructure/product-index.migrator.ts`:

```typescript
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
      settings: PRODUCT_INDEX_SETTINGS,
      mappings: PRODUCT_INDEX_MAPPINGS as never,
    });

    let docsCopied = 0;
    if (oldIndices.length > 0) {
      this.logger.log(`Reindex ${oldIndices.join(',')} → ${newIndex}`);
      const result = await this.es.reindex({
        source: { index: oldIndices, size: 500 },
        dest: { index: newIndex },
        refresh: true,
        wait_for_completion: true,
      });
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
    const allIndices = await this.es.cat.indices({ format: 'json', index: `${SEARCH_INDEX_PREFIX}*` });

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
```

- [ ] **Step 2.3.2:** Register in SearchModule providers/exports:

```typescript
import { ProductIndexMigrator } from './infrastructure/product-index.migrator';

providers: [..., ProductIndexMigrator],
exports: [..., ProductIndexMigrator],
```

- [ ] **Step 2.3.3:** Verify TS:

```bash
cd backend && pnpm exec tsc --noEmit
```

### Task 2.4: Admin reindex endpoint

**Files:**
- Create: `backend/src/modules/search/dto/reindex.dto.ts`
- Create: `backend/src/modules/search/controllers/search-admin.controller.ts`
- Modify: `backend/src/modules/search/search.module.ts`

- [ ] **Step 2.4.1:** Create `backend/src/modules/search/dto/reindex.dto.ts`:

```typescript
import { IsBoolean, IsOptional, IsString, Matches } from 'class-validator';

export class ReindexBodyDto {
  @IsOptional()
  @IsString()
  @Matches(/^[0-9_]+$/, { message: 'targetVersion must contain only digits and underscores' })
  targetVersion?: string;

  @IsOptional()
  @IsBoolean()
  fullBackfill?: boolean;
}
```

- [ ] **Step 2.4.2:** Create `backend/src/modules/search/controllers/search-admin.controller.ts`:

```typescript
import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { ProductIndexMigrator, ReindexResult } from '../infrastructure/product-index.migrator';
import { ReindexBodyDto } from '../dto/reindex.dto';

@ApiTags('Admin · Search')
@ApiBearerAuth()
@Controller('admin/search')
@UseGuards(PoliciesGuard)
export class SearchAdminController {
  constructor(private readonly migrator: ProductIndexMigrator) {}

  @Post('reindex')
  @RequirePermissions('search:admin')
  async reindex(@Body() body: ReindexBodyDto): Promise<ReindexResult> {
    return this.migrator.reindex(body.targetVersion);
  }
}
```

- [ ] **Step 2.4.3:** Add `search:admin` permission. Locate permissions definition:

```bash
grep -rn "PERMISSIONS\b\|export const PERMISSIONS" backend/src/modules/authz --include="*.ts"
```

Add `'search:admin'` to the SEARCH section of the permissions object. Add to ADMIN role mapping.

- [ ] **Step 2.4.4:** Register controller in SearchModule:

```typescript
import { SearchAdminController } from './controllers/search-admin.controller';

@Module({
  imports: [/* AuthzModule already global */],
  controllers: [SearchAdminController],
  providers: [...],
  exports: [...],
})
```

- [ ] **Step 2.4.5:** Verify + manual test:

```bash
cd backend && pnpm exec tsc --noEmit
pnpm start:dev
# Login as ADMIN, get JWT token
curl -X POST http://localhost:8000/admin/search/reindex \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{}'
```

Expected JSON response: `{ newIndex, oldIndices, docsCopied: 0, durationMs }`. Index alias `products` now points to new index.

Verify in Kibana DevTools (`http://localhost:5601/app/dev_tools#/console`):
```
GET _cat/aliases/products
GET _cat/indices/products_v*
```

### Task 2.5: End-of-Slice 2 verification

- [ ] **Step 2.5.1:** Run all checks:

```bash
cd backend && pnpm exec tsc --noEmit
curl -s http://localhost:9200/products | jq '.[].settings.index.analysis.analyzer.vi_analyzer'
curl -s http://localhost:9200/products | jq '.[].mappings.properties.name'
```

Expected: `vi_analyzer` with icu_tokenizer; `name` field has 3 analyzers (vi/search/edge_ngram).

- [ ] **Step 2.5.2:** SKIP commit (user reviews code).

---

## Slice 3 — Sync Pipeline (Outbox → RabbitMQ → ES)

**Goal:** Producer emits `search.product.upserted/deleted` events transactionally with product mutations. Consumer reads ProductDetailView, indexes ES, handles idempotency + DLQ. Backfill service for initial population. After this slice, creating a product → search returns it within 5s.

### Task 3.1: Add search event types to existing outbox infrastructure

**Files:**
- Modify: `backend/src/modules/product/services/product.service.ts` (or wherever Product mutations happen)

- [ ] **Step 3.1.1:** Locate ProductService:

```bash
find backend/src/modules/product -name "product.service.ts"
grep -rn "OutboxService\|outboxEvent\.create\|emit.*product\." backend/src/modules/product
```

- [ ] **Step 3.1.2:** Open ProductService. In `create()` method, after Product + ProductDetailView are inserted in same transaction, add outbox event emit. Use the existing pattern (likely `this.outboxService.emit()` or `tx.outboxEvent.create()`):

```typescript
import { SEARCH_EVENT_TYPES } from '@modules/search/constants/search-events';

// Inside transaction, after Product + ProductDetailView created:
await tx.outboxEvent.create({
  data: {
    aggregateType: 'Product',
    aggregateId: created.id,
    eventType: SEARCH_EVENT_TYPES.PRODUCT_UPSERTED,
    payload: { productId: created.id },
    routingKey: 'search.product.upserted',
    exchange: 'search.events',
  },
});
```

Repeat in `update()` (same event) and `delete()` (use `PRODUCT_DELETED`).

The exact field names (`aggregateType`, `exchange`, `routingKey`) must match the existing OutboxEvent schema. Inspect:

```bash
grep -A 30 "model OutboxEvent" backend/prisma/models/*.prisma
```

Adapt field names if different.

- [ ] **Step 3.1.3:** Verify TS:

```bash
cd backend && pnpm exec tsc --noEmit
```

### Task 3.2: SearchDocument shape + toSearchDocument helper

**Files:**
- Create: `backend/src/modules/search/domain/search-document.ts`

- [ ] **Step 3.2.1:** Create `backend/src/modules/search/domain/search-document.ts`:

```typescript
export interface SearchDocument {
  productId: string;
  shopId: string;
  categoryId: string;
  categoryPath: string[];
  name: string;
  description: string;
  minPrice: number;
  maxPrice: number;
  avgRating: number;
  reviewCount: number;
  soldCount: number;
  status: 'ACTIVE' | 'INACTIVE' | 'DRAFT';
  isFlashSale: boolean;
  isDeleted: boolean;
  thumbnailUrl: string;
  slug: string;
  skuAttributes: Array<{ key: string; value: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface ProductViewForIndex {
  id: string;
  shopId: string;
  categoryId: string;
  categoryPath?: string[];
  name: string;
  description: string;
  minPrice: bigint | number | string;
  maxPrice: bigint | number | string;
  avgRating: number | null;
  reviewCount: number;
  soldCount: number;
  status: string;
  isFlashSale: boolean;
  isDeleted: boolean;
  thumbnailUrl: string | null;
  slug: string;
  skuAttributes?: Array<{ key: string; value: string }>;
  createdAt: Date;
  updatedAt: Date;
}

export function toSearchDocument(view: ProductViewForIndex): SearchDocument {
  return {
    productId: view.id,
    shopId: view.shopId,
    categoryId: view.categoryId,
    categoryPath: view.categoryPath ?? [view.categoryId],
    name: view.name,
    description: view.description,
    minPrice: Number(view.minPrice),
    maxPrice: Number(view.maxPrice),
    avgRating: view.avgRating ?? 0,
    reviewCount: view.reviewCount,
    soldCount: view.soldCount,
    status: view.status as SearchDocument['status'],
    isFlashSale: view.isFlashSale,
    isDeleted: view.isDeleted,
    thumbnailUrl: view.thumbnailUrl ?? '',
    slug: view.slug,
    skuAttributes: view.skuAttributes ?? [],
    createdAt: view.createdAt.toISOString(),
    updatedAt: view.updatedAt.toISOString(),
  };
}
```

### Task 3.3: SearchSyncService (ES write logic)

**Files:**
- Create: `backend/src/modules/search/services/search-sync.service.ts`
- Modify: `backend/src/modules/search/search.module.ts`

- [ ] **Step 3.3.1:** Inspect ProductDetailView repository to know how to fetch by id:

```bash
grep -rn "class ProductView" backend/src/modules/product-view --include="*.ts"
grep -rn "findById\|findUnique.*productView" backend/src/modules/product-view --include="*.ts"
```

Use the existing repository method (likely `ProductViewRepository.findById(productId)`).

- [ ] **Step 3.3.2:** Create `backend/src/modules/search/services/search-sync.service.ts`:

```typescript
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { ELASTICSEARCH_CLIENT } from '../infrastructure/elasticsearch-client.provider';
import { ProductViewRepository } from '@modules/product-view/product-view.repository';
import { SEARCH_INDEX_ALIAS } from '../constants/search-events';
import { toSearchDocument } from '../domain/search-document';

@Injectable()
export class SearchSyncService {
  private readonly logger = new Logger(SearchSyncService.name);

  constructor(
    @Inject(ELASTICSEARCH_CLIENT) private readonly es: Client,
    private readonly viewRepo: ProductViewRepository,
  ) {}

  async upsertProduct(productId: string): Promise<void> {
    const view = await this.viewRepo.findById(productId);
    if (!view || view.isDeleted) {
      this.logger.debug(`Product ${productId} not found / soft-deleted → delete from ES`);
      await this.deleteProduct(productId);
      return;
    }
    const doc = toSearchDocument(view);
    await this.es.index({
      index: SEARCH_INDEX_ALIAS,
      id: productId,
      document: doc,
      refresh: false,
    });
    this.logger.debug(`Upserted product ${productId} into ES`);
  }

  async deleteProduct(productId: string): Promise<void> {
    try {
      await this.es.delete({ index: SEARCH_INDEX_ALIAS, id: productId });
      this.logger.debug(`Deleted product ${productId} from ES`);
    } catch (err) {
      const statusCode = (err as { statusCode?: number }).statusCode;
      if (statusCode === 404) return;
      throw err;
    }
  }

  async bulkUpsert(views: Array<{ id: string } & Record<string, unknown>>): Promise<{ indexed: number; errors: number }> {
    if (views.length === 0) return { indexed: 0, errors: 0 };

    const operations: unknown[] = [];
    for (const v of views as any[]) {
      const doc = toSearchDocument(v);
      operations.push({ index: { _index: SEARCH_INDEX_ALIAS, _id: v.id } });
      operations.push(doc);
    }

    const result = await this.es.bulk({ refresh: false, operations });
    let errors = 0;
    if (result.errors) {
      for (const item of result.items) {
        if (item.index?.error) errors++;
      }
    }
    return { indexed: views.length - errors, errors };
  }
}
```

- [ ] **Step 3.3.3:** Register SearchSyncService in SearchModule. Also need to import ProductViewModule for ProductViewRepository:

```typescript
import { ProductViewModule } from '@modules/product-view/product-view.module';
import { SearchSyncService } from './services/search-sync.service';

@Module({
  imports: [ProductViewModule],
  providers: [..., SearchSyncService],
  exports: [..., SearchSyncService],
})
```

If ProductViewModule does not export ProductViewRepository, modify it to export.

- [ ] **Step 3.3.4:** Verify TS:

```bash
cd backend && pnpm exec tsc --noEmit
```

### Task 3.4: SearchSyncConsumer (RabbitMQ subscriber)

**Files:**
- Create: `backend/src/modules/search/consumers/search-sync.consumer.ts`
- Modify: `backend/src/modules/search/search.module.ts`

- [ ] **Step 3.4.1:** Check existing RabbitMQ config:

```bash
grep -rn "RabbitMQModule\|@golevelup/nestjs-rabbitmq" backend/src --include="*.ts" -l | head -5
```

Find how other consumers (e.g. ProductViewConsumer) declare bindings, queues, DLQ. Mirror the same pattern.

- [ ] **Step 3.4.2:** Create `backend/src/modules/search/consumers/search-sync.consumer.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { RabbitSubscribe, Nack } from '@golevelup/nestjs-rabbitmq';
import { Redis } from 'ioredis';
import { InjectRedis } from '@nestjs-modules/ioredis';
import { SearchSyncService } from '../services/search-sync.service';
import {
  SEARCH_EXCHANGE,
  SEARCH_QUEUE,
  SEARCH_DLX_EXCHANGE,
  SEARCH_DLQ,
  SEARCH_ROUTING_KEYS,
  SEARCH_EVENT_TYPES,
} from '../constants/search-events';

interface SyncMessage {
  messageId: string;
  correlationId?: string;
  occurredAt: string;
  eventType: string;
  payload: { productId: string };
}

@Injectable()
export class SearchSyncConsumer {
  private readonly logger = new Logger(SearchSyncConsumer.name);

  constructor(
    private readonly sync: SearchSyncService,
    @InjectRedis() private readonly redis: Redis,
  ) {}

  @RabbitSubscribe({
    exchange: SEARCH_EXCHANGE,
    routingKey: [SEARCH_ROUTING_KEYS.PRODUCT_UPSERTED, SEARCH_ROUTING_KEYS.PRODUCT_DELETED],
    queue: SEARCH_QUEUE,
    queueOptions: {
      durable: true,
      deadLetterExchange: SEARCH_DLX_EXCHANGE,
      deadLetterRoutingKey: SEARCH_DLQ,
      arguments: { 'x-max-priority': 10 },
    },
    createQueueIfNotExists: true,
  })
  async handle(msg: SyncMessage): Promise<Nack | undefined> {
    const idempotencyKey = `search:processed:${msg.messageId}`;
    const acquired = await this.redis.set(idempotencyKey, '1', 'EX', 86400, 'NX');
    if (acquired !== 'OK') {
      this.logger.debug(`Duplicate message ${msg.messageId}, skip`);
      return undefined;
    }

    try {
      if (msg.eventType === SEARCH_EVENT_TYPES.PRODUCT_UPSERTED) {
        await this.sync.upsertProduct(msg.payload.productId);
      } else if (msg.eventType === SEARCH_EVENT_TYPES.PRODUCT_DELETED) {
        await this.sync.deleteProduct(msg.payload.productId);
      } else {
        this.logger.warn(`Unknown eventType: ${msg.eventType}`);
      }
      return undefined;
    } catch (err) {
      const e = err as { statusCode?: number; meta?: { statusCode?: number } };
      const code = e.statusCode ?? e.meta?.statusCode ?? 0;
      await this.redis.del(idempotencyKey);

      if (code >= 400 && code < 500) {
        this.logger.error(`Permanent error ${code} for ${msg.messageId}, ack to avoid loop`, err);
        return undefined;
      }
      this.logger.warn(`Transient error for ${msg.messageId}, requeue`, err);
      return new Nack(true);
    }
  }
}
```

- [ ] **Step 3.4.3:** Register consumer in SearchModule. Ensure RabbitMQModule + Redis module are imported (likely already global). If not, import explicitly:

```typescript
import { SearchSyncConsumer } from './consumers/search-sync.consumer';

providers: [..., SearchSyncConsumer],
```

- [ ] **Step 3.4.4:** Verify the existing OutboxRelay publishes to the `search.events` exchange. Locate the relay:

```bash
grep -rn "outboxEvent.findMany.*publishedAt\|OutboxRelay" backend/src --include="*.ts"
```

It should publish to the exchange named in the OutboxEvent row (`event.exchange`). If the relay hard-codes an exchange, modify it to read from `event.exchange` field.

- [ ] **Step 3.4.5:** Verify TS + manual smoke:

```bash
cd backend && pnpm exec tsc --noEmit
pnpm start:dev
# In another shell, create a product via existing API:
curl -X POST http://localhost:8000/products \
  -H "Authorization: Bearer <SELLER_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{ "name": "Test Phase11 ABCDEF", "shopId": "...", "categoryId": "...", "skus": [...] }'

# Wait 5s, then:
curl -s "http://localhost:9200/products/_doc/<newProductId>" | jq '.found'
```

Expected: `true`.

### Task 3.5: DLQ replay endpoint

**Files:**
- Modify: `backend/src/modules/search/controllers/search-admin.controller.ts`
- Create: `backend/src/modules/search/services/search-dlq.service.ts`

- [ ] **Step 3.5.1:** Create `backend/src/modules/search/services/search-dlq.service.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import {
  SEARCH_EXCHANGE,
  SEARCH_DLQ,
  SEARCH_ROUTING_KEYS,
} from '../constants/search-events';

@Injectable()
export class SearchDlqService {
  private readonly logger = new Logger(SearchDlqService.name);

  constructor(private readonly amqp: AmqpConnection) {}

  async replayDlq(limit = 100): Promise<{ replayed: number }> {
    let replayed = 0;
    const channel = this.amqp.channel;

    for (let i = 0; i < limit; i++) {
      const msg = await channel.get(SEARCH_DLQ, { noAck: false });
      if (!msg) break;

      const content = JSON.parse(msg.content.toString());
      const routingKey = content.eventType === 'search.product.deleted'
        ? SEARCH_ROUTING_KEYS.PRODUCT_DELETED
        : SEARCH_ROUTING_KEYS.PRODUCT_UPSERTED;

      this.amqp.publish(SEARCH_EXCHANGE, routingKey, content);
      channel.ack(msg);
      replayed++;
    }

    this.logger.log(`Replayed ${replayed} messages from DLQ`);
    return { replayed };
  }

  async dlqSize(): Promise<number> {
    const queue = await this.amqp.channel.checkQueue(SEARCH_DLQ);
    return queue.messageCount;
  }
}
```

- [ ] **Step 3.5.2:** Add endpoint in SearchAdminController:

```typescript
import { SearchDlqService } from '../services/search-dlq.service';

constructor(
  private readonly migrator: ProductIndexMigrator,
  private readonly dlq: SearchDlqService,
) {}

@Post('dlq/replay')
@RequirePermissions('search:admin')
async replayDlq(): Promise<{ replayed: number }> {
  return this.dlq.replayDlq();
}

@Get('dlq/size')
@RequirePermissions('search:admin')
async dlqSize(): Promise<{ size: number }> {
  return { size: await this.dlq.dlqSize() };
}
```

Add `import { Get }` if missing.

- [ ] **Step 3.5.3:** Register SearchDlqService in SearchModule providers.

### Task 3.6: BackfillService (initial population + reindex source)

**Files:**
- Create: `backend/src/modules/search/services/search-backfill.service.ts`
- Modify: `backend/src/modules/search/controllers/search-admin.controller.ts`

- [ ] **Step 3.6.1:** Create `backend/src/modules/search/services/search-backfill.service.ts`:

```typescript
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ProductViewRepository } from '@modules/product-view/product-view.repository';
import { SearchSyncService } from './search-sync.service';

@Injectable()
export class SearchBackfillService {
  private readonly logger = new Logger(SearchBackfillService.name);

  constructor(
    private readonly viewRepo: ProductViewRepository,
    private readonly sync: SearchSyncService,
  ) {}

  async backfillAll(batchSize = 500): Promise<{ total: number; indexed: number; errors: number }> {
    let cursor: string | undefined = undefined;
    let total = 0;
    let indexed = 0;
    let errors = 0;

    this.logger.log(`Starting backfill (batch=${batchSize})`);
    while (true) {
      const batch = await this.viewRepo.findAllCursor({ limit: batchSize, cursor });
      if (batch.items.length === 0) break;

      const result = await this.sync.bulkUpsert(batch.items as never);
      indexed += result.indexed;
      errors += result.errors;
      total += batch.items.length;

      this.logger.log(`Backfill progress: ${total} (indexed=${indexed} errors=${errors})`);

      if (!batch.nextCursor) break;
      cursor = batch.nextCursor;
    }
    this.logger.log(`Backfill complete: total=${total} indexed=${indexed} errors=${errors}`);
    return { total, indexed, errors };
  }
}
```

> If `ProductViewRepository.findAllCursor` signature differs, adapt parameters. Inspect:
> ```bash
> grep -A 10 "findAllCursor\|findManyCursor" backend/src/modules/product-view/product-view.repository.ts
> ```

- [ ] **Step 3.6.2:** Wire into admin controller `reindex` to optionally call backfill:

```typescript
import { SearchBackfillService } from '../services/search-backfill.service';

constructor(
  // ...
  private readonly backfill: SearchBackfillService,
) {}

@Post('reindex')
@RequirePermissions('search:admin')
async reindex(@Body() body: ReindexBodyDto) {
  const result = await this.migrator.reindex(body.targetVersion);
  if (body.fullBackfill) {
    const stats = await this.backfill.backfillAll();
    return { ...result, backfill: stats };
  }
  return result;
}
```

- [ ] **Step 3.6.3:** Register SearchBackfillService in SearchModule providers/exports.

- [ ] **Step 3.6.4:** Verify + manual smoke:

```bash
cd backend && pnpm exec tsc --noEmit
pnpm start:dev
# Backfill all existing products:
curl -X POST http://localhost:8000/admin/search/reindex \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{ "fullBackfill": true }'

# Verify counts match:
curl -s "http://localhost:9200/products/_count" | jq '.count'
# Should match number of rows in product_detail_view where is_deleted=false
```

### Task 3.7: End-of-Slice 3 verification

- [ ] **Step 3.7.1:** Full sync smoke test:

```bash
cd backend && pnpm exec tsc --noEmit
# Create product, wait 5s, search ES:
PRODUCT_NAME="Smoke Phase11 $(date +%s)"
# ... POST /products with that name
sleep 5
curl -s "http://localhost:9200/products/_search" \
  -H "Content-Type: application/json" \
  -d "{\"query\":{\"match\":{\"name\":\"$PRODUCT_NAME\"}}}" | jq '.hits.total.value'
# Should be >= 1
```

- [ ] **Step 3.7.2:** SKIP commit (user reviews).

---

## Slice 4 — Search API Backend (search + suggest + popular + did-you-mean)

**Goal:** Build the main read endpoints. After this slice, `GET /search?q=iphone` returns ranked, filtered, faceted results in JSON. `GET /search/suggest?q=iph` returns hybrid autocomplete. `GET /search/popular` returns top queries.

### Task 4.1: DTOs + validation

**Files:**
- Create: `backend/src/modules/search/dto/search-query.dto.ts`
- Create: `backend/src/modules/search/dto/search-suggest.dto.ts`
- Create: `backend/src/modules/search/dto/search-result.dto.ts`
- Create: `backend/src/modules/search/dto/facet.dto.ts`

- [ ] **Step 4.1.1:** Create `backend/src/modules/search/dto/search-query.dto.ts`:

```typescript
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export enum SearchSortOption {
  RELEVANCE = 'relevance',
  SOLD = 'sold',
  PRICE_ASC = 'price_asc',
  PRICE_DESC = 'price_desc',
  NEWEST = 'newest',
  RATING = 'rating',
}

const SAFE_QUERY_REGEX = /^[\p{L}\p{N}\s\-_.,]+$/u;

export class SearchQueryDto {
  @IsString()
  @MaxLength(100)
  @Matches(SAFE_QUERY_REGEX, { message: 'Query contains unsupported characters' })
  q!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  rating?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  shopId?: string;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isFlashSale?: boolean;

  @IsOptional()
  @IsEnum(SearchSortOption)
  sort?: SearchSortOption = SearchSortOption.RELEVANCE;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 24;
}
```

- [ ] **Step 4.1.2:** Create `backend/src/modules/search/dto/search-suggest.dto.ts`:

```typescript
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

const SAFE_QUERY_REGEX = /^[\p{L}\p{N}\s\-_.,]+$/u;

export class SearchSuggestDto {
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  @Matches(SAFE_QUERY_REGEX)
  q!: string;
}
```

- [ ] **Step 4.1.3:** Create `backend/src/modules/search/dto/facet.dto.ts`:

```typescript
export interface CategoryFacet {
  categoryId: string;
  count: number;
}

export interface PriceRangeFacet {
  from?: number;
  to?: number;
  count: number;
}

export interface RatingFacet {
  from: number;
  count: number;
}

export interface SearchFacets {
  categories: CategoryFacet[];
  priceRanges: PriceRangeFacet[];
  ratings: RatingFacet[];
}
```

- [ ] **Step 4.1.4:** Create `backend/src/modules/search/dto/search-result.dto.ts`:

```typescript
import { SearchFacets } from './facet.dto';

export interface SearchResultItem {
  productId: string;
  shopId: string;
  name: string;
  nameHighlight?: string;
  slug: string;
  thumbnailUrl: string;
  minPrice: number;
  maxPrice: number;
  avgRating: number;
  reviewCount: number;
  soldCount: number;
  isFlashSale: boolean;
}

export interface SearchResultDto {
  items: SearchResultItem[];
  totalEstimate: number;
  nextCursor: string | null;
  facets: SearchFacets | null;
  didYouMean: string | null;
  degraded: boolean;
  degradedReason?: string;
  backend: 'elasticsearch' | 'postgres-fts';
}

export interface SearchSuggestProduct {
  productId: string;
  name: string;
  slug: string;
  thumbnailUrl: string;
  minPrice: number;
}

export interface SearchSuggestDtoResponse {
  products: SearchSuggestProduct[];
  suggestions: string[];
}
```

- [ ] **Step 4.1.5:** Verify TS:

```bash
cd backend && pnpm exec tsc --noEmit
```

### Task 4.2: FilterBuilder + RankingStrategy

**Files:**
- Create: `backend/src/modules/search/domain/filter-builder.ts`
- Create: `backend/src/modules/search/domain/ranking-strategy.ts`

- [ ] **Step 4.2.1:** Create `backend/src/modules/search/domain/filter-builder.ts`:

```typescript
import { SearchQueryDto } from '../dto/search-query.dto';

export function buildFilters(dto: SearchQueryDto): Array<Record<string, unknown>> {
  const filters: Array<Record<string, unknown>> = [
    { term: { isDeleted: false } },
    { term: { status: 'ACTIVE' } },
  ];

  if (dto.category) {
    filters.push({ term: { categoryPath: dto.category } });
  }
  if (dto.shopId) {
    filters.push({ term: { shopId: dto.shopId } });
  }
  if (typeof dto.isFlashSale === 'boolean') {
    filters.push({ term: { isFlashSale: dto.isFlashSale } });
  }

  const priceFilter: Record<string, number> = {};
  if (typeof dto.minPrice === 'number') priceFilter.gte = dto.minPrice;
  if (typeof dto.maxPrice === 'number') priceFilter.lte = dto.maxPrice;
  if (Object.keys(priceFilter).length > 0) {
    filters.push({ range: { minPrice: priceFilter } });
  }

  if (typeof dto.rating === 'number') {
    filters.push({ range: { avgRating: { gte: dto.rating } } });
  }

  return filters;
}
```

- [ ] **Step 4.2.2:** Create `backend/src/modules/search/domain/ranking-strategy.ts`:

```typescript
import { SearchSortOption } from '../dto/search-query.dto';

export const FUNCTION_SCORE_FUNCTIONS = [
  {
    field_value_factor: {
      field: 'soldCount',
      factor: 0.1,
      modifier: 'log1p',
      missing: 0,
    },
  },
  {
    field_value_factor: {
      field: 'avgRating',
      factor: 0.5,
      modifier: 'none',
      missing: 3.5,
    },
  },
  {
    filter: { term: { isFlashSale: true } },
    weight: 1.3,
  },
];

export function buildSort(option: SearchSortOption): Array<Record<string, unknown>> {
  switch (option) {
    case SearchSortOption.SOLD:
      return [{ soldCount: 'desc' }, { _score: 'desc' }, { productId: 'asc' }];
    case SearchSortOption.PRICE_ASC:
      return [{ minPrice: 'asc' }, { productId: 'asc' }];
    case SearchSortOption.PRICE_DESC:
      return [{ minPrice: 'desc' }, { productId: 'asc' }];
    case SearchSortOption.NEWEST:
      return [{ createdAt: 'desc' }, { productId: 'asc' }];
    case SearchSortOption.RATING:
      return [{ avgRating: 'desc' }, { reviewCount: 'desc' }, { productId: 'asc' }];
    case SearchSortOption.RELEVANCE:
    default:
      return [{ _score: 'desc' }, { productId: 'asc' }];
  }
}

export const AGGREGATIONS = {
  categories: {
    terms: { field: 'categoryPath', size: 20 },
  },
  price_ranges: {
    range: {
      field: 'minPrice',
      ranges: [
        { to: 1000000 },
        { from: 1000000, to: 5000000 },
        { from: 5000000, to: 20000000 },
        { from: 20000000 },
      ],
    },
  },
  ratings: {
    range: {
      field: 'avgRating',
      ranges: [
        { from: 4 },
        { from: 3, to: 4 },
        { from: 1, to: 3 },
      ],
    },
  },
};
```

### Task 4.3: SearchService.search() implementation

**Files:**
- Create: `backend/src/modules/search/services/search.service.ts`
- Modify: `backend/src/modules/search/search.module.ts`

- [ ] **Step 4.3.1:** Create `backend/src/modules/search/services/search.service.ts`:

```typescript
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { ELASTICSEARCH_CLIENT } from '../infrastructure/elasticsearch-client.provider';
import { SEARCH_INDEX_ALIAS } from '../constants/search-events';
import { SearchQueryDto, SearchSortOption } from '../dto/search-query.dto';
import { SearchResultDto, SearchResultItem } from '../dto/search-result.dto';
import { SearchFacets } from '../dto/facet.dto';
import { buildFilters } from '../domain/filter-builder';
import { FUNCTION_SCORE_FUNCTIONS, buildSort, AGGREGATIONS } from '../domain/ranking-strategy';

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(@Inject(ELASTICSEARCH_CLIENT) private readonly es: Client) {}

  async search(dto: SearchQueryDto): Promise<SearchResultDto> {
    const filters = buildFilters(dto);
    const sort = buildSort(dto.sort ?? SearchSortOption.RELEVANCE);
    const limit = dto.limit ?? 24;

    const body: Record<string, unknown> = {
      query: {
        function_score: {
          query: {
            bool: {
              must: [
                {
                  multi_match: {
                    query: dto.q,
                    fields: ['name^3', 'description'],
                    fuzziness: 'AUTO',
                    operator: 'and',
                    minimum_should_match: '75%',
                  },
                },
              ],
              filter: filters,
            },
          },
          functions: FUNCTION_SCORE_FUNCTIONS,
          score_mode: 'sum',
          boost_mode: 'multiply',
        },
      },
      size: limit,
      track_total_hits: 1000,
      sort,
      aggs: AGGREGATIONS,
      highlight: {
        fields: { name: {} },
        pre_tags: ['<mark>'],
        post_tags: ['</mark>'],
      },
    };

    if (dto.cursor) {
      const decoded = this.decodeCursor(dto.cursor);
      if (decoded) body.search_after = decoded;
    }

    const result = await this.es.search({ index: SEARCH_INDEX_ALIAS, body });

    const items: SearchResultItem[] = result.hits.hits.map((hit: any) => ({
      productId: hit._source.productId,
      shopId: hit._source.shopId,
      name: hit._source.name,
      nameHighlight: hit.highlight?.name?.[0],
      slug: hit._source.slug,
      thumbnailUrl: hit._source.thumbnailUrl,
      minPrice: hit._source.minPrice,
      maxPrice: hit._source.maxPrice,
      avgRating: hit._source.avgRating,
      reviewCount: hit._source.reviewCount,
      soldCount: hit._source.soldCount,
      isFlashSale: hit._source.isFlashSale,
    }));

    const lastHit = result.hits.hits[result.hits.hits.length - 1] as any;
    const nextCursor =
      result.hits.hits.length === limit && lastHit?.sort
        ? this.encodeCursor(lastHit.sort)
        : null;

    const facets = this.extractFacets(result.aggregations);
    const totalEstimate =
      typeof result.hits.total === 'object'
        ? (result.hits.total as { value: number }).value
        : (result.hits.total as number) ?? 0;

    return {
      items,
      totalEstimate,
      nextCursor,
      facets,
      didYouMean: null,
      degraded: false,
      backend: 'elasticsearch',
    };
  }

  private extractFacets(aggs: any): SearchFacets {
    return {
      categories: (aggs?.categories?.buckets ?? []).map((b: any) => ({
        categoryId: b.key,
        count: b.doc_count,
      })),
      priceRanges: (aggs?.price_ranges?.buckets ?? []).map((b: any) => ({
        from: b.from,
        to: b.to,
        count: b.doc_count,
      })),
      ratings: (aggs?.ratings?.buckets ?? []).map((b: any) => ({
        from: b.from,
        count: b.doc_count,
      })),
    };
  }

  private encodeCursor(sortValues: unknown[]): string {
    return Buffer.from(JSON.stringify(sortValues)).toString('base64url');
  }

  private decodeCursor(cursor: string): unknown[] | null {
    try {
      return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf-8'));
    } catch {
      return null;
    }
  }
}
```

- [ ] **Step 4.3.2:** Register in SearchModule providers/exports.

- [ ] **Step 4.3.3:** Verify TS:

```bash
cd backend && pnpm exec tsc --noEmit
```

### Task 4.4: Did-you-mean (term suggester)

**Files:**
- Modify: `backend/src/modules/search/services/search.service.ts`

- [ ] **Step 4.4.1:** Add did-you-mean integration. Modify `search()` body to include suggest, and process the response:

```typescript
// Add to body BEFORE the search call:
body.suggest = {
  did_you_mean: {
    text: dto.q,
    term: { field: 'name', suggest_mode: 'popular', max_edits: 2 },
  },
};

// After computing items, before return:
let didYouMean: string | null = null;
if (items.length < 3 && (result as any).suggest?.did_you_mean) {
  const suggestArr = (result as any).suggest.did_you_mean as Array<any>;
  for (const sugg of suggestArr) {
    if (sugg.options.length > 0) {
      const best = sugg.options[0];
      if (best.text !== dto.q.toLowerCase()) {
        didYouMean = best.text;
        break;
      }
    }
  }
}

// Replace `didYouMean: null,` with `didYouMean,` in the return object.
```

- [ ] **Step 4.4.2:** Verify TS.

### Task 4.5: SearchSuggestService (autocomplete hybrid)

**Files:**
- Create: `backend/src/modules/search/services/search-suggest.service.ts`
- Modify: `backend/src/modules/search/search.module.ts`

- [ ] **Step 4.5.1:** Create `backend/src/modules/search/services/search-suggest.service.ts`:

```typescript
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { Redis } from 'ioredis';
import { InjectRedis } from '@nestjs-modules/ioredis';
import { ELASTICSEARCH_CLIENT } from '../infrastructure/elasticsearch-client.provider';
import { SEARCH_INDEX_ALIAS } from '../constants/search-events';
import { SearchSuggestDtoResponse } from '../dto/search-result.dto';

@Injectable()
export class SearchSuggestService {
  private readonly logger = new Logger(SearchSuggestService.name);

  constructor(
    @Inject(ELASTICSEARCH_CLIENT) private readonly es: Client,
    @InjectRedis() private readonly redis: Redis,
  ) {}

  async suggest(q: string): Promise<SearchSuggestDtoResponse> {
    const products = await this.suggestProducts(q);
    const suggestions = await this.suggestQueries(q);
    return { products, suggestions };
  }

  private async suggestProducts(q: string) {
    const result = await this.es.search({
      index: SEARCH_INDEX_ALIAS,
      body: {
        query: {
          bool: {
            must: { match: { 'name.autocomplete': { query: q, operator: 'and' } } },
            filter: [{ term: { isDeleted: false } }, { term: { status: 'ACTIVE' } }],
          },
        },
        size: 5,
        _source: ['productId', 'name', 'slug', 'thumbnailUrl', 'minPrice'],
      },
    });
    return result.hits.hits.map((hit: any) => ({
      productId: hit._source.productId,
      name: hit._source.name,
      slug: hit._source.slug,
      thumbnailUrl: hit._source.thumbnailUrl,
      minPrice: hit._source.minPrice,
    }));
  }

  private async suggestQueries(q: string): Promise<string[]> {
    // Pull from Redis cache of popular queries — keyed by prefix
    const cacheKey = `search:suggest:queries:${q.toLowerCase()}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached) as string[];
      } catch {
        // fall through
      }
    }

    // Fallback: derive from search_log via lightweight prefix scan in cache of top queries
    const popularRaw = await this.redis.get('search:popular:v1:top20');
    if (!popularRaw) return [];
    try {
      const popular = JSON.parse(popularRaw) as Array<{ query: string }>;
      const matches = popular
        .filter((p) => p.query.toLowerCase().startsWith(q.toLowerCase()))
        .slice(0, 5)
        .map((p) => p.query);
      await this.redis.set(cacheKey, JSON.stringify(matches), 'EX', 300);
      return matches;
    } catch {
      return [];
    }
  }
}
```

- [ ] **Step 4.5.2:** Register SearchSuggestService in SearchModule.

### Task 4.6: Popular searches service + cron

**Files:**
- Create: `backend/src/modules/search/services/search-popular.service.ts`
- Modify: `backend/src/modules/search/search.module.ts`

- [ ] **Step 4.6.1:** Ensure `@nestjs/schedule` is registered globally. Check:

```bash
grep -rn "ScheduleModule\.forRoot" backend/src --include="*.ts"
```

If not, install + import:
```bash
cd backend && pnpm add @nestjs/schedule
```

In `app.module.ts`:
```typescript
import { ScheduleModule } from '@nestjs/schedule';
imports: [..., ScheduleModule.forRoot()],
```

- [ ] **Step 4.6.2:** Create `backend/src/modules/search/services/search-popular.service.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Redis } from 'ioredis';
import { InjectRedis } from '@nestjs-modules/ioredis';
import { PrismaService } from '@core/database/prisma.service';

interface PopularQuery {
  query: string;
  searchCount: number;
}

@Injectable()
export class SearchPopularService {
  private readonly logger = new Logger(SearchPopularService.name);
  private readonly CACHE_KEY = 'search:popular:v1:top20';

  constructor(
    @InjectRedis() private readonly redis: Redis,
    private readonly prisma: PrismaService,
  ) {}

  // 02:00 UTC+7 daily — low-traffic window
  @Cron('0 2 * * *', { timeZone: 'Asia/Ho_Chi_Minh' })
  async refreshPopular(): Promise<void> {
    this.logger.log('Refreshing popular searches...');
    const rows = await this.prisma.$queryRaw<PopularQuery[]>`
      SELECT query, COUNT(*)::int AS "searchCount"
      FROM search_log
      WHERE created_at > NOW() - INTERVAL '7 days'
        AND result_count > 0
      GROUP BY query
      ORDER BY COUNT(*) DESC
      LIMIT 20
    `;
    await this.redis.set(this.CACHE_KEY, JSON.stringify(rows), 'EX', 3600);
    this.logger.log(`Refreshed ${rows.length} popular searches`);
  }

  async getPopular(): Promise<PopularQuery[]> {
    const cached = await this.redis.get(this.CACHE_KEY);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch {
        // fall through
      }
    }
    await this.refreshPopular();
    const fresh = await this.redis.get(this.CACHE_KEY);
    return fresh ? JSON.parse(fresh) : [];
  }
}
```

Note: `search_log` table will be created in Slice 7. For now this service may not work but compiles.

- [ ] **Step 4.6.3:** Register SearchPopularService in SearchModule.

### Task 4.7: SearchController

**Files:**
- Create: `backend/src/modules/search/controllers/search.controller.ts`
- Modify: `backend/src/modules/search/search.module.ts`

- [ ] **Step 4.7.1:** Create `backend/src/modules/search/controllers/search.controller.ts`:

```typescript
import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SearchService } from '../services/search.service';
import { SearchSuggestService } from '../services/search-suggest.service';
import { SearchPopularService } from '../services/search-popular.service';
import { SearchQueryDto } from '../dto/search-query.dto';
import { SearchSuggestDto } from '../dto/search-suggest.dto';
import { SearchResultDto, SearchSuggestDtoResponse } from '../dto/search-result.dto';

@ApiTags('Search')
@Controller('search')
export class SearchController {
  constructor(
    private readonly search: SearchService,
    private readonly suggest: SearchSuggestService,
    private readonly popular: SearchPopularService,
  ) {}

  @Get()
  async doSearch(@Query() dto: SearchQueryDto): Promise<SearchResultDto> {
    return this.search.search(dto);
  }

  @Get('suggest')
  async doSuggest(@Query() dto: SearchSuggestDto): Promise<SearchSuggestDtoResponse> {
    return this.suggest.suggest(dto.q);
  }

  @Get('popular')
  async getPopular(): Promise<{ items: Array<{ query: string; searchCount: number }> }> {
    return { items: await this.popular.getPopular() };
  }
}
```

- [ ] **Step 4.7.2:** Register SearchController in SearchModule `controllers` array.

- [ ] **Step 4.7.3:** Verify + manual test:

```bash
cd backend && pnpm exec tsc --noEmit
pnpm start:dev
# Test search:
curl -s "http://localhost:8000/search?q=iphone" | jq '.items | length, .totalEstimate, .backend'
# Test suggest:
curl -s "http://localhost:8000/search/suggest?q=iph" | jq '.products | length, .suggestions'
# Test popular:
curl -s "http://localhost:8000/search/popular" | jq '.items | length'
```

### Task 4.8: End-of-Slice 4 verification

- [ ] **Step 4.8.1:** Full check:

```bash
cd backend && pnpm exec tsc --noEmit
# All endpoints respond 200 OK
curl -I "http://localhost:8000/search?q=iphone"
curl -I "http://localhost:8000/search/suggest?q=ip"
curl -I "http://localhost:8000/search/popular"
```

- [ ] **Step 4.8.2:** SKIP commit.

---

## Slice 5 — Resilience (Circuit Breaker + Postgres FTS Fallback + Cache + Rate Limit)

**Goal:** Wrap ES queries in opossum circuit breaker. When ES fails repeatedly, fall back to Postgres FTS (tsvector + GIN). Redis cache for hot queries (60s) + stampede prevention. Rate limit search endpoints. After this slice, stopping ES container → search still works (degraded).

### Task 5.1: Postgres tsvector migration

**Files:**
- Create: `backend/prisma/migrations/<ts>_phase_11_product_view_tsvector/migration.sql`

- [ ] **Step 5.1.1:** Verify Postgres `unaccent` extension is installed:

```bash
docker compose exec postgres psql -U postgres -d flash_sale -c "\dx unaccent"
```

If not, the migration must create it.

- [ ] **Step 5.1.2:** Generate Prisma migration skeleton via existing helper (or manually):

```bash
cd backend
mkdir -p prisma/migrations/$(date +%Y%m%d%H%M%S)_phase_11_product_view_tsvector
```

Create `migration.sql` inside that folder:

```sql
-- Phase 11: Add search_vector tsvector column to product_detail_view for fallback search

CREATE EXTENSION IF NOT EXISTS unaccent;

ALTER TABLE "ProductDetailView"
  ADD COLUMN IF NOT EXISTS search_vector tsvector
    GENERATED ALWAYS AS (
      to_tsvector(
        'simple',
        unaccent(coalesce("name", '')) || ' ' || unaccent(coalesce("description", ''))
      )
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_pdv_search_vector
  ON "ProductDetailView" USING GIN (search_vector);
```

> Note: the actual table name may be different. Inspect:
> ```bash
> grep -rn "product_detail_view\|ProductDetailView" backend/prisma --include="*.prisma" --include="*.sql"
> ```
> Adjust the table name accordingly (could be `ProductView` not `ProductDetailView`).

- [ ] **Step 5.1.3:** Audit migration via skill `audit-migration` (per AGENTS.md rule). Skip if absent. Then apply:

```bash
cd backend && pnpm prisma migrate deploy
```

Verify:
```bash
docker compose exec postgres psql -U postgres -d flash_sale -c "\d \"ProductDetailView\""
docker compose exec postgres psql -U postgres -d flash_sale -c "SELECT to_tsvector('simple', unaccent('Điện Thoại iPhone 15'));"
```

Expected: shows `search_vector` column and tokens like `dien thoai iphone 15`.

### Task 5.2: SearchFallbackService (Postgres FTS)

**Files:**
- Create: `backend/src/modules/search/services/search-fallback.service.ts`

- [ ] **Step 5.2.1:** Create `backend/src/modules/search/services/search-fallback.service.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from '@core/database/prisma.service';
import { SearchQueryDto } from '../dto/search-query.dto';
import { SearchResultDto, SearchResultItem } from '../dto/search-result.dto';

@Injectable()
export class SearchFallbackService {
  private readonly logger = new Logger(SearchFallbackService.name);

  constructor(private readonly prisma: PrismaService) {}

  async search(dto: SearchQueryDto): Promise<SearchResultDto> {
    const tsquery = this.toTsQuery(dto.q);
    if (!tsquery) {
      return this.emptyResult();
    }

    const filters: Prisma.Sql[] = [
      Prisma.sql`"isDeleted" = false`,
      Prisma.sql`"status" = 'ACTIVE'`,
      Prisma.sql`search_vector @@ to_tsquery('simple', ${tsquery})`,
    ];

    if (dto.category) {
      filters.push(Prisma.sql`"categoryId" = ${dto.category}`);
    }
    if (typeof dto.minPrice === 'number') {
      filters.push(Prisma.sql`"minPrice" >= ${dto.minPrice}`);
    }
    if (typeof dto.maxPrice === 'number') {
      filters.push(Prisma.sql`"minPrice" <= ${dto.maxPrice}`);
    }
    if (typeof dto.rating === 'number') {
      filters.push(Prisma.sql`"avgRating" >= ${dto.rating}`);
    }

    const whereClause = Prisma.join(filters, ' AND ');
    const limit = Math.min(dto.limit ?? 24, 24);

    const rows = await this.prisma.$queryRaw<Array<{
      productId: string;
      shopId: string;
      name: string;
      slug: string;
      thumbnailUrl: string | null;
      minPrice: bigint;
      maxPrice: bigint;
      avgRating: number | null;
      reviewCount: number;
      soldCount: number;
      isFlashSale: boolean;
    }>>`
      SELECT
        "id"           AS "productId",
        "shopId"       AS "shopId",
        "name"         AS "name",
        "slug"         AS "slug",
        "thumbnailUrl" AS "thumbnailUrl",
        "minPrice"     AS "minPrice",
        "maxPrice"     AS "maxPrice",
        "avgRating"    AS "avgRating",
        "reviewCount"  AS "reviewCount",
        "soldCount"    AS "soldCount",
        "isFlashSale"  AS "isFlashSale"
      FROM "ProductDetailView"
      WHERE ${whereClause}
      ORDER BY ts_rank(search_vector, to_tsquery('simple', ${tsquery})) DESC, "id" ASC
      LIMIT ${limit}
    `;

    const items: SearchResultItem[] = rows.map((r) => ({
      productId: r.productId,
      shopId: r.shopId,
      name: r.name,
      slug: r.slug,
      thumbnailUrl: r.thumbnailUrl ?? '',
      minPrice: Number(r.minPrice),
      maxPrice: Number(r.maxPrice),
      avgRating: r.avgRating ?? 0,
      reviewCount: r.reviewCount,
      soldCount: r.soldCount,
      isFlashSale: r.isFlashSale,
    }));

    return {
      items,
      totalEstimate: items.length,
      nextCursor: null,
      facets: null,
      didYouMean: null,
      degraded: true,
      degradedReason: 'search_engine_unavailable',
      backend: 'postgres-fts',
    };
  }

  private toTsQuery(q: string): string | null {
    const tokens = q.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return null;
    return tokens
      .map((w) => `${w.replace(/[^\p{L}\p{N}]/gu, '')}:*`)
      .filter(Boolean)
      .join(' & ');
  }

  private emptyResult(): SearchResultDto {
    return {
      items: [],
      totalEstimate: 0,
      nextCursor: null,
      facets: null,
      didYouMean: null,
      degraded: true,
      degradedReason: 'search_engine_unavailable',
      backend: 'postgres-fts',
    };
  }
}
```

> Field/table name must match real schema. If `ProductDetailView` uses snake_case columns (`min_price`, `is_deleted`), adjust the SQL accordingly. Inspect:
> ```bash
> grep -A 30 "model ProductDetailView\|model ProductView" backend/prisma/models/*.prisma
> ```

- [ ] **Step 5.2.2:** Register SearchFallbackService in SearchModule.

### Task 5.3: Circuit Breaker (opossum)

**Files:**
- Create: `backend/src/modules/search/infrastructure/search-circuit-breaker.ts`

- [ ] **Step 5.3.1:** Create `backend/src/modules/search/infrastructure/search-circuit-breaker.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common';
import CircuitBreaker from 'opossum';

@Injectable()
export class SearchCircuitBreaker {
  private readonly logger = new Logger(SearchCircuitBreaker.name);
  private breaker: CircuitBreaker<unknown[], unknown> | null = null;

  wrap<TArgs extends unknown[], TResult>(
    action: (...args: TArgs) => Promise<TResult>,
  ): (...args: TArgs) => Promise<TResult> {
    const breaker = new CircuitBreaker(action as (...args: unknown[]) => Promise<unknown>, {
      timeout: 1500,
      errorThresholdPercentage: 50,
      resetTimeout: 30_000,
      rollingCountTimeout: 10_000,
      volumeThreshold: 5,
      name: 'elasticsearch',
    });

    breaker.on('open', () => this.logger.warn('Circuit breaker OPEN (Elasticsearch)'));
    breaker.on('halfOpen', () => this.logger.log('Circuit breaker HALF_OPEN'));
    breaker.on('close', () => this.logger.log('Circuit breaker CLOSED'));

    this.breaker = breaker as never;
    return (...args: TArgs) => breaker.fire(...args) as Promise<TResult>;
  }

  isOpen(): boolean {
    return this.breaker?.opened ?? false;
  }
}
```

- [ ] **Step 5.3.2:** Register SearchCircuitBreaker in SearchModule. Make it singleton-like by exporting.

### Task 5.4: Wire fallback + circuit breaker into SearchService

**Files:**
- Modify: `backend/src/modules/search/services/search.service.ts`

- [ ] **Step 5.4.1:** Refactor SearchService to use circuit breaker + fallback. Update constructor + add new method `executeWithFallback`:

```typescript
import { SearchFallbackService } from './search-fallback.service';
import { SearchCircuitBreaker } from '../infrastructure/search-circuit-breaker';

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);
  private readonly esSearchWithBreaker: (dto: SearchQueryDto) => Promise<SearchResultDto>;

  constructor(
    @Inject(ELASTICSEARCH_CLIENT) private readonly es: Client,
    private readonly fallback: SearchFallbackService,
    private readonly breaker: SearchCircuitBreaker,
  ) {
    this.esSearchWithBreaker = this.breaker.wrap<[SearchQueryDto], SearchResultDto>(
      (dto) => this.searchViaElasticsearch(dto),
    );
  }

  async search(dto: SearchQueryDto): Promise<SearchResultDto> {
    try {
      return await this.esSearchWithBreaker(dto);
    } catch (err) {
      this.logger.warn('ES search failed, using Postgres fallback', err);
      return this.fallback.search(dto);
    }
  }

  private async searchViaElasticsearch(dto: SearchQueryDto): Promise<SearchResultDto> {
    // Move the existing body of search() here unchanged
    // ... [all the body of the previous search() method]
  }

  // ... rest unchanged
}
```

> The full refactor: take the entire body of what was `search()` and rename it to `searchViaElasticsearch()`. New public `search()` simply wraps with breaker + falls back.

- [ ] **Step 5.4.2:** Verify TS:

```bash
cd backend && pnpm exec tsc --noEmit
```

- [ ] **Step 5.4.3:** Manual test fallback:

```bash
docker compose stop elasticsearch
sleep 30  # give breaker time to OPEN after 5 failures
curl -s "http://localhost:8000/search?q=iphone" | jq '.degraded, .backend, .items | length'
# Expected: true, "postgres-fts", number
docker compose start elasticsearch
sleep 20  # ES coming back, then 2 successful searches close the breaker
```

### Task 5.5: SearchCacheService (Redis cache + stampede prevention)

**Files:**
- Create: `backend/src/modules/search/services/search-cache.service.ts`
- Modify: `backend/src/modules/search/services/search.service.ts`

- [ ] **Step 5.5.1:** Create `backend/src/modules/search/services/search-cache.service.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { InjectRedis } from '@nestjs-modules/ioredis';
import { createHash } from 'crypto';

@Injectable()
export class SearchCacheService {
  private readonly logger = new Logger(SearchCacheService.name);

  constructor(@InjectRedis() private readonly redis: Redis) {}

  hashKey(parts: Record<string, unknown>): string {
    const sorted = Object.keys(parts)
      .sort()
      .map((k) => `${k}=${JSON.stringify(parts[k] ?? '')}`)
      .join('&');
    return createHash('sha256').update(sorted).digest('hex').slice(0, 32);
  }

  async getOrFetch<T>(
    key: string,
    ttlSeconds: number,
    fetcher: () => Promise<T>,
  ): Promise<T> {
    const cached = await this.redis.get(key);
    if (cached) {
      try {
        return JSON.parse(cached) as T;
      } catch {
        // fall through to refetch
      }
    }

    const lockKey = `lock:${key}`;
    const acquired = await this.redis.set(lockKey, '1', 'EX', 5, 'NX');
    if (acquired !== 'OK') {
      // Another request is fetching; wait 100ms and retry cache
      await new Promise((r) => setTimeout(r, 100));
      const second = await this.redis.get(key);
      if (second) {
        try {
          return JSON.parse(second) as T;
        } catch {
          // fall through
        }
      }
      // Lock holder may have failed — just fetch ourselves
    }

    try {
      const value = await fetcher();
      await this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
      return value;
    } finally {
      await this.redis.del(lockKey);
    }
  }

  async invalidate(pattern: string): Promise<number> {
    const keys = await this.redis.keys(pattern);
    if (keys.length === 0) return 0;
    return this.redis.del(...keys);
  }
}
```

- [ ] **Step 5.5.2:** Wire cache into `SearchService.search()`:

```typescript
import { SearchCacheService } from './search-cache.service';

constructor(
  // ...
  private readonly cache: SearchCacheService,
) {
  // ...
}

async search(dto: SearchQueryDto): Promise<SearchResultDto> {
  const cacheKey = `search:v1:${this.cache.hashKey(dto as never)}`;
  return this.cache.getOrFetch(cacheKey, 60, async () => {
    try {
      return await this.esSearchWithBreaker(dto);
    } catch (err) {
      this.logger.warn('ES search failed, using Postgres fallback', err);
      return this.fallback.search(dto);
    }
  });
}
```

> Note: degraded responses should NOT be cached for long. Optionally check `result.degraded` before caching, skip cache write if true.

Adjust:

```typescript
async search(dto: SearchQueryDto): Promise<SearchResultDto> {
  const cacheKey = `search:v1:${this.cache.hashKey(dto as never)}`;
  const cached = await this.cache.getOrFetch(cacheKey, 60, async () => {
    try {
      return await this.esSearchWithBreaker(dto);
    } catch (err) {
      this.logger.warn('ES search failed, using Postgres fallback', err);
      const fallback = await this.fallback.search(dto);
      return { ...fallback, __noCache: true } as never;
    }
  });
  if ((cached as any).__noCache) {
    await this.cache.invalidate(cacheKey);
    const { __noCache, ...rest } = cached as any;
    return rest;
  }
  return cached;
}
```

- [ ] **Step 5.5.3:** Wire cache into SearchSuggestService (same pattern, 5min TTL).

- [ ] **Step 5.5.4:** Register SearchCacheService in SearchModule providers/exports.

### Task 5.6: Rate limiting

**Files:**
- Create: `backend/src/modules/search/infrastructure/search-rate-limit.guard.ts`
- Modify: `backend/src/modules/search/controllers/search.controller.ts`

- [ ] **Step 5.6.1:** Check existing rate-limit infrastructure:

```bash
grep -rn "ThrottlerGuard\|@Throttle\|RateLimitGuard\|@nestjs/throttler" backend/src --include="*.ts" -l
```

If `@nestjs/throttler` already installed, use it via `@Throttle()` decorator directly on controller methods:

```typescript
import { Throttle } from '@nestjs/throttler';

@Throttle({
  search: { limit: 60, ttl: 60_000 },
})
@Get()
async doSearch(@Query() dto: SearchQueryDto) { ... }

@Throttle({
  suggest: { limit: 300, ttl: 60_000 },
})
@Get('suggest')
async doSuggest(@Query() dto: SearchSuggestDto) { ... }

@Throttle({
  popular: { limit: 30, ttl: 60_000 },
})
@Get('popular')
async getPopular() { ... }
```

Throttler config (in app.module.ts or where ThrottlerModule is registered) should support multiple named throttlers. If existing config only has one default, add named throttlers:

```typescript
ThrottlerModule.forRoot([
  { name: 'default', limit: 100, ttl: 60_000 },
  { name: 'search', limit: 60, ttl: 60_000 },
  { name: 'suggest', limit: 300, ttl: 60_000 },
  { name: 'popular', limit: 30, ttl: 60_000 },
]),
```

- [ ] **Step 5.6.2:** Override authenticated limit (120/min for /search instead of 60). Implement a custom guard if throttler doesn't support per-user override. Inline option: use throttler's `tracker` config.

Reference: https://docs.nestjs.com/security/rate-limiting — for now, single anonymous-style limit is acceptable for Phase 11; authenticated higher tier can be Phase 13.

- [ ] **Step 5.6.3:** Verify TS + manual test:

```bash
cd backend && pnpm exec tsc --noEmit
pnpm start:dev
# Burst test:
for i in {1..70}; do curl -s -o /dev/null -w "%{http_code}\n" "http://localhost:8000/search?q=test$i"; done | sort | uniq -c
# Expected: ~60 × 200 + ~10 × 429
```

### Task 5.7: End-of-Slice 5 verification

- [ ] **Step 5.7.1:** Full resilience smoke:

```bash
cd backend && pnpm exec tsc --noEmit
# Cache hit on repeat:
curl -w '%{time_total}\n' -o /dev/null -s "http://localhost:8000/search?q=samsung"
curl -w '%{time_total}\n' -o /dev/null -s "http://localhost:8000/search?q=samsung"
# Second should be much faster (cache hit)

# Circuit breaker:
docker compose stop elasticsearch
sleep 30
curl -s "http://localhost:8000/search?q=iphone" | jq '.degraded, .backend'
# Expected: true, "postgres-fts"
docker compose start elasticsearch
```

- [ ] **Step 5.7.2:** SKIP commit.

---

## Slice 6 — Observability (Metrics + Structured Logs)

**Goal:** Expose `/metrics` endpoint with prom-client counters/histograms. Add structured logs for key events (executed, zero_result, fallback_triggered, sync.failed, dlq.message_added). Kibana DevTools is already available from Slice 1.

### Task 6.1: Install prom-client + create metrics module

**Files:**
- Modify: `backend/package.json`
- Create: `backend/src/modules/search/metrics/search-metrics.ts`

- [ ] **Step 6.1.1:** Install prom-client:

```bash
cd backend && pnpm add prom-client
```

- [ ] **Step 6.1.2:** Create `backend/src/modules/search/metrics/search-metrics.ts`:

```typescript
import { Injectable } from '@nestjs/common';
import { Counter, Histogram, Registry } from 'prom-client';

@Injectable()
export class SearchMetrics {
  readonly registry = new Registry();

  readonly requestsTotal = new Counter({
    name: 'search_requests_total',
    help: 'Total search requests',
    labelNames: ['endpoint', 'status', 'degraded'] as const,
    registers: [this.registry],
  });

  readonly resultsZero = new Counter({
    name: 'search_results_zero_total',
    help: 'Search queries returning 0 results',
    registers: [this.registry],
  });

  readonly cacheHit = new Counter({
    name: 'search_cache_hit_total',
    help: 'Search cache hits',
    labelNames: ['cache_type'] as const,
    registers: [this.registry],
  });

  readonly esErrors = new Counter({
    name: 'search_es_errors_total',
    help: 'Elasticsearch errors',
    labelNames: ['error_type'] as const,
    registers: [this.registry],
  });

  readonly syncEvents = new Counter({
    name: 'search_sync_events_total',
    help: 'Search sync consumer events',
    labelNames: ['event_type', 'status'] as const,
    registers: [this.registry],
  });

  readonly dlqSize = new Counter({
    name: 'search_sync_dlq_size',
    help: 'Search sync DLQ message count',
    registers: [this.registry],
  });

  readonly latencySeconds = new Histogram({
    name: 'search_latency_seconds',
    help: 'Search request latency',
    labelNames: ['endpoint', 'backend'] as const,
    buckets: [0.01, 0.05, 0.1, 0.5, 1, 5],
    registers: [this.registry],
  });

  readonly syncLagSeconds = new Histogram({
    name: 'search_sync_lag_seconds',
    help: 'Time between DB commit and ES indexing',
    buckets: [0.5, 1, 2, 5, 10, 30],
    registers: [this.registry],
  });
}
```

- [ ] **Step 6.1.3:** Register SearchMetrics in SearchModule providers/exports.

### Task 6.2: /metrics endpoint

**Files:**
- Create: `backend/src/modules/search/controllers/metrics.controller.ts`
- Modify: `backend/src/modules/search/search.module.ts`

- [ ] **Step 6.2.1:** Decide endpoint location. Best: dedicated controller at `/metrics` outside SearchController. Create `backend/src/modules/search/controllers/metrics.controller.ts`:

```typescript
import { Controller, Get, Res } from '@nestjs/common';
import { Response } from 'express';
import { SearchMetrics } from '../metrics/search-metrics';

@Controller('metrics')
export class MetricsController {
  constructor(private readonly metrics: SearchMetrics) {}

  @Get()
  async getMetrics(@Res() res: Response): Promise<void> {
    res.set('Content-Type', this.metrics.registry.contentType);
    res.send(await this.metrics.registry.metrics());
  }
}
```

> Note: if app already has a global `/metrics` from another module, merge registries instead of new controller. Inspect:
> ```bash
> grep -rn "prom-client\|Registry()\|/metrics" backend/src --include="*.ts"
> ```

- [ ] **Step 6.2.2:** Register MetricsController in SearchModule `controllers` array.

- [ ] **Step 6.2.3:** Verify:

```bash
cd backend && pnpm exec tsc --noEmit
pnpm start:dev
curl -s http://localhost:8000/metrics | grep search_
```

Expected: lines for `search_requests_total`, `search_latency_seconds_bucket`, etc.

### Task 6.3: Wire metrics into SearchService

**Files:**
- Modify: `backend/src/modules/search/services/search.service.ts`

- [ ] **Step 6.3.1:** Inject SearchMetrics + instrument `search()`:

```typescript
import { SearchMetrics } from '../metrics/search-metrics';

constructor(
  // ...
  private readonly metrics: SearchMetrics,
) { ... }

async search(dto: SearchQueryDto): Promise<SearchResultDto> {
  const endTimer = this.metrics.latencySeconds.startTimer({ endpoint: 'search' });
  try {
    const cacheKey = `search:v1:${this.cache.hashKey(dto as never)}`;

    // Track cache hit
    const cached = await (this.cache as any).redis.get(cacheKey);
    if (cached) {
      this.metrics.cacheHit.inc({ cache_type: 'search' });
      endTimer({ backend: 'cache' });
      try {
        const parsed = JSON.parse(cached);
        this.metrics.requestsTotal.inc({ endpoint: 'search', status: 'ok', degraded: 'false' });
        return parsed;
      } catch {
        // continue
      }
    }

    const result = await this.executeWithFallback(dto);

    endTimer({ backend: result.backend });
    this.metrics.requestsTotal.inc({
      endpoint: 'search',
      status: 'ok',
      degraded: result.degraded ? 'true' : 'false',
    });
    if (result.items.length === 0) {
      this.metrics.resultsZero.inc();
    }

    if (!result.degraded) {
      await (this.cache as any).redis.set(cacheKey, JSON.stringify(result), 'EX', 60);
    }
    return result;
  } catch (err) {
    endTimer({ backend: 'error' });
    this.metrics.requestsTotal.inc({ endpoint: 'search', status: 'error', degraded: 'false' });
    this.metrics.esErrors.inc({ error_type: (err as Error).name || 'unknown' });
    throw err;
  }
}

private async executeWithFallback(dto: SearchQueryDto): Promise<SearchResultDto> {
  try {
    return await this.esSearchWithBreaker(dto);
  } catch (err) {
    this.logger.warn('ES search failed, using Postgres fallback', err);
    return this.fallback.search(dto);
  }
}
```

> Note: this exposes cache state via private path. Better long-term to add `get` and `set` to SearchCacheService and inject. Slice can refactor later.

- [ ] **Step 6.3.2:** Verify TS:

```bash
cd backend && pnpm exec tsc --noEmit
```

### Task 6.4: Structured logs

**Files:**
- Modify: `backend/src/modules/search/services/search.service.ts`
- Modify: `backend/src/modules/search/consumers/search-sync.consumer.ts`

- [ ] **Step 6.4.1:** Add structured log call at end of SearchService.search():

```typescript
this.logger.log({
  event: 'search.executed',
  query: dto.q,
  resultCount: result.items.length,
  backend: result.backend,
  degraded: result.degraded,
  cacheHit: cached != null,
});
```

- [ ] **Step 6.4.2:** Log search.zero_result, search.fallback_triggered, search.sync.failed, search.dlq.message_added at the appropriate places (already done by previous tasks' logger calls — verify they include `{ event: '<name>', ... }` structured payload).

### Task 6.5: End-of-Slice 6 verification

- [ ] **Step 6.5.1:** Full check:

```bash
cd backend && pnpm exec tsc --noEmit
curl -s "http://localhost:8000/search?q=test" >/dev/null
curl -s http://localhost:8000/metrics | grep search_requests_total
```

- [ ] **Step 6.5.2:** SKIP commit.

---

## Slice 7 — Analytics Minimal (SearchLog)

**Goal:** Create `search_log` partitioned table. SearchService writes fire-and-forget on every request. Daily cron aggregates top queries. Drop partition > 90 days.

### Task 7.1: search_log Prisma model + migration

**Files:**
- Create: `backend/prisma/models/search/search-log.prisma`
- Create: `backend/prisma/migrations/<ts>_phase_11_search_log/migration.sql`

- [ ] **Step 7.1.1:** Check existing Prisma schema setup (multi-file):

```bash
ls backend/prisma/models/
grep -A 3 "schemas" backend/prisma/schema.prisma
```

- [ ] **Step 7.1.2:** Create `backend/prisma/models/search/search-log.prisma`:

```prisma
model SearchLog {
  id                 String   @id @default(uuid()) @db.Uuid
  userId             String?  @db.Uuid
  sessionId          String?  @db.VarChar(64)
  query              String   @db.VarChar(200)
  filtersHash        String?  @db.VarChar(64)
  resultCount        Int
  clickedProductId   String?  @db.Uuid
  source             String?  @db.VarChar(20)
  createdAt          DateTime @default(now()) @db.Timestamp(6)

  @@index([query, createdAt])
  @@map("search_log")
  @@schema("search")
}
```

> The `@@schema("search")` requires Postgres multi-schema. If project uses single schema, omit `@@schema` and adjust accordingly. Inspect:
> ```bash
> grep "schemas" backend/prisma/schema.prisma
> ```

- [ ] **Step 7.1.3:** Generate migration via Prisma helper:

```bash
cd backend && pnpm prisma migrate dev --create-only --name phase_11_search_log
```

This creates `backend/prisma/migrations/<ts>_phase_11_search_log/migration.sql`. Replace its content with a partitioned table definition (Prisma cannot generate partitions natively):

```sql
-- Phase 11: search_log partitioned by month

CREATE SCHEMA IF NOT EXISTS "search";

CREATE TABLE "search"."search_log" (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId"            UUID,
  "sessionId"         VARCHAR(64),
  query               VARCHAR(200) NOT NULL,
  "filtersHash"       VARCHAR(64),
  "resultCount"       INTEGER NOT NULL,
  "clickedProductId"  UUID,
  source              VARCHAR(20),
  "createdAt"         TIMESTAMP(6) NOT NULL DEFAULT NOW()
) PARTITION BY RANGE ("createdAt");

CREATE TABLE "search"."search_log_2026_05"
  PARTITION OF "search"."search_log"
  FOR VALUES FROM ('2026-05-01') TO ('2026-06-01');

CREATE TABLE "search"."search_log_2026_06"
  PARTITION OF "search"."search_log"
  FOR VALUES FROM ('2026-06-01') TO ('2026-07-01');

CREATE INDEX "idx_search_log_query"
  ON "search"."search_log" (query, "createdAt");

CREATE INDEX "idx_search_log_zero"
  ON "search"."search_log" ("createdAt")
  WHERE "resultCount" = 0;
```

- [ ] **Step 7.1.4:** Audit via skill `audit-migration`. Apply:

```bash
cd backend && pnpm prisma generate && pnpm prisma migrate deploy
```

Verify:

```bash
docker compose exec postgres psql -U postgres -d flash_sale -c "\d+ search.search_log"
```

Expected: shows partitioned + 2 child partitions.

### Task 7.2: SearchLogService

**Files:**
- Create: `backend/src/modules/search/services/search-log.service.ts`

- [ ] **Step 7.2.1:** Create `backend/src/modules/search/services/search-log.service.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@core/database/prisma.service';
import { createHash } from 'crypto';

export interface SearchLogInput {
  userId?: string;
  sessionId?: string;
  query: string;
  filters?: Record<string, unknown>;
  resultCount: number;
  source?: 'search-bar' | 'autocomplete' | 'category';
}

@Injectable()
export class SearchLogService {
  private readonly logger = new Logger(SearchLogService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Fire-and-forget — never block search response */
  log(input: SearchLogInput): void {
    const filtersHash = input.filters
      ? createHash('sha256').update(JSON.stringify(input.filters)).digest('hex').slice(0, 32)
      : null;

    this.prisma.searchLog
      .create({
        data: {
          userId: input.userId ?? null,
          sessionId: input.sessionId ?? null,
          query: input.query.slice(0, 200),
          filtersHash,
          resultCount: input.resultCount,
          source: input.source ?? 'search-bar',
        },
      })
      .catch((err) => this.logger.warn('Failed to write search_log', err));
  }
}
```

- [ ] **Step 7.2.2:** Register in SearchModule.

### Task 7.3: Wire SearchLogService into SearchService

**Files:**
- Modify: `backend/src/modules/search/services/search.service.ts`
- Modify: `backend/src/modules/search/controllers/search.controller.ts`

- [ ] **Step 7.3.1:** Pass request user info to search. Update controller to extract userId from JWT (auth optional for guest search):

```typescript
import { Req } from '@nestjs/common';
import { Request } from 'express';

@Get()
async doSearch(
  @Query() dto: SearchQueryDto,
  @Req() req: Request & { user?: { id?: string }; sessionId?: string },
): Promise<SearchResultDto> {
  return this.search.search(dto, {
    userId: req.user?.id,
    sessionId: req.sessionId,
  });
}
```

- [ ] **Step 7.3.2:** Update `SearchService.search()` signature:

```typescript
async search(
  dto: SearchQueryDto,
  context?: { userId?: string; sessionId?: string },
): Promise<SearchResultDto> {
  // ... existing logic ...
  this.searchLog.log({
    userId: context?.userId,
    sessionId: context?.sessionId,
    query: dto.q,
    filters: {
      category: dto.category,
      minPrice: dto.minPrice,
      maxPrice: dto.maxPrice,
      rating: dto.rating,
      sort: dto.sort,
    },
    resultCount: result.items.length,
    source: 'search-bar',
  });
  return result;
}
```

Inject SearchLogService in constructor.

### Task 7.4: Monthly partition rotation cron

**Files:**
- Create: `backend/src/modules/search/services/search-log-partition.service.ts`

- [ ] **Step 7.4.1:** Create `backend/src/modules/search/services/search-log-partition.service.ts`:

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '@core/database/prisma.service';
import { Prisma } from 'src/generated/prisma/client';

@Injectable()
export class SearchLogPartitionService {
  private readonly logger = new Logger(SearchLogPartitionService.name);

  constructor(private readonly prisma: PrismaService) {}

  // Run on the 1st of each month at 01:00 UTC+7
  @Cron('0 1 1 * *', { timeZone: 'Asia/Ho_Chi_Minh' })
  async rotatePartitions(): Promise<void> {
    await this.ensureNextMonthPartition();
    await this.dropPartitionsOlderThan(90);
  }

  private async ensureNextMonthPartition(): Promise<void> {
    const now = new Date();
    const target = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const end = new Date(target.getFullYear(), target.getMonth() + 1, 1);

    const partitionName = `search_log_${target.getFullYear()}_${String(target.getMonth() + 1).padStart(2, '0')}`;

    const fromStr = target.toISOString().slice(0, 10);
    const toStr = end.toISOString().slice(0, 10);

    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "search"."${partitionName}"
      PARTITION OF "search"."search_log"
      FOR VALUES FROM ('${fromStr}') TO ('${toStr}');
    `);
    this.logger.log(`Ensured partition ${partitionName}`);
  }

  private async dropPartitionsOlderThan(days: number): Promise<void> {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);

    const cutoffStr = cutoff.toISOString().slice(0, 10);

    const partitions = await this.prisma.$queryRaw<Array<{ partition_name: string }>>`
      SELECT child.relname AS partition_name
      FROM pg_inherits
      JOIN pg_class parent ON pg_inherits.inhparent = parent.oid
      JOIN pg_class child ON pg_inherits.inhrelid = child.oid
      JOIN pg_namespace ns ON child.relnamespace = ns.oid
      WHERE parent.relname = 'search_log'
        AND ns.nspname = 'search'
    `;

    for (const p of partitions) {
      const match = p.partition_name.match(/^search_log_(\d{4})_(\d{2})$/);
      if (!match) continue;
      const [, year, month] = match;
      const partitionStart = new Date(`${year}-${month}-01`);
      if (partitionStart < cutoff) {
        await this.prisma.$executeRawUnsafe(
          `DROP TABLE IF EXISTS "search"."${p.partition_name}"`,
        );
        this.logger.log(`Dropped old partition ${p.partition_name}`);
      }
    }
  }
}
```

- [ ] **Step 7.4.2:** Register in SearchModule.

### Task 7.5: End-of-Slice 7 verification

- [ ] **Step 7.5.1:** Smoke:

```bash
cd backend && pnpm exec tsc --noEmit
# Trigger a search:
curl -s "http://localhost:8000/search?q=iphone" >/dev/null

# Verify log row:
docker compose exec postgres psql -U postgres -d flash_sale -c \
  "SELECT query, result_count, created_at FROM search.search_log ORDER BY created_at DESC LIMIT 5;"

# Trigger popular refresh:
curl -s "http://localhost:8000/search/popular" | jq '.items | length'
```

- [ ] **Step 7.5.2:** SKIP commit.

---

## Slice 8 — Frontend (Shopee-style Search UX)

**Goal:** Global sticky search bar + hybrid autocomplete + `/search` page + facet sidebar + filter chips + infinite scroll + URL state + degraded banner + mobile drawer + homepage popular widget.

### Task 8.1: Module scaffold + types + searchService

**Files:**
- Create: `frontend/src/modules/search/types/search.types.ts`
- Create: `frontend/src/modules/search/services/searchService.ts`
- Create: `frontend/src/modules/search/index.ts`

- [ ] **Step 8.1.1:** Inspect existing modules pattern:

```bash
ls frontend/src/modules/
cat frontend/src/modules/category/index.ts 2>/dev/null | head -20
grep -A 20 "class.*Service\|apiClient" frontend/src/modules/category/services/*.ts 2>/dev/null | head -50
```

- [ ] **Step 8.1.2:** Create `frontend/src/modules/search/types/search.types.ts`:

```typescript
export type SearchSortOption =
  | 'relevance'
  | 'sold'
  | 'price_asc'
  | 'price_desc'
  | 'newest'
  | 'rating';

export interface SearchFilters {
  q: string;
  category?: string;
  minPrice?: number;
  maxPrice?: number;
  rating?: number;
  shopId?: string;
  isFlashSale?: boolean;
  sort?: SearchSortOption;
}

export interface SearchResultItem {
  productId: string;
  shopId: string;
  name: string;
  nameHighlight?: string;
  slug: string;
  thumbnailUrl: string;
  minPrice: number;
  maxPrice: number;
  avgRating: number;
  reviewCount: number;
  soldCount: number;
  isFlashSale: boolean;
}

export interface CategoryFacet {
  categoryId: string;
  count: number;
}
export interface PriceRangeFacet {
  from?: number;
  to?: number;
  count: number;
}
export interface RatingFacet {
  from: number;
  count: number;
}
export interface SearchFacets {
  categories: CategoryFacet[];
  priceRanges: PriceRangeFacet[];
  ratings: RatingFacet[];
}

export interface SearchPage {
  items: SearchResultItem[];
  totalEstimate: number;
  nextCursor: string | null;
  facets: SearchFacets | null;
  didYouMean: string | null;
  degraded: boolean;
  degradedReason?: string;
  backend: 'elasticsearch' | 'postgres-fts';
}

export interface SearchSuggestProduct {
  productId: string;
  name: string;
  slug: string;
  thumbnailUrl: string;
  minPrice: number;
}

export interface SearchSuggestResponse {
  products: SearchSuggestProduct[];
  suggestions: string[];
}

export interface PopularSearch {
  query: string;
  searchCount: number;
}
```

- [ ] **Step 8.1.3:** Create `frontend/src/modules/search/services/searchService.ts`:

```typescript
import { apiClient } from '@/lib/apiClient';
import type {
  SearchFilters,
  SearchPage,
  SearchSuggestResponse,
  PopularSearch,
} from '../types/search.types';

class SearchService {
  async search(
    filters: SearchFilters,
    opts: { cursor?: string; limit?: number; signal?: AbortSignal } = {},
  ): Promise<{ data: SearchPage; degradedHeader: boolean }> {
    const params = new URLSearchParams();
    params.set('q', filters.q);
    if (filters.category) params.set('category', filters.category);
    if (filters.minPrice != null) params.set('minPrice', String(filters.minPrice));
    if (filters.maxPrice != null) params.set('maxPrice', String(filters.maxPrice));
    if (filters.rating != null) params.set('rating', String(filters.rating));
    if (filters.shopId) params.set('shopId', filters.shopId);
    if (filters.isFlashSale != null) params.set('isFlashSale', String(filters.isFlashSale));
    if (filters.sort) params.set('sort', filters.sort);
    if (opts.cursor) params.set('cursor', opts.cursor);
    if (opts.limit != null) params.set('limit', String(opts.limit));

    const res = await apiClient.get<SearchPage>(`/search?${params}`, { signal: opts.signal });
    return {
      data: res.data,
      degradedHeader: res.headers?.['x-search-degraded'] === 'true',
    };
  }

  async suggest(q: string, signal?: AbortSignal): Promise<SearchSuggestResponse> {
    const res = await apiClient.get<SearchSuggestResponse>(
      `/search/suggest?q=${encodeURIComponent(q)}`,
      { signal },
    );
    return res.data;
  }

  async popular(): Promise<PopularSearch[]> {
    const res = await apiClient.get<{ items: PopularSearch[] }>(`/search/popular`);
    return res.data.items;
  }
}

export const searchService = new SearchService();
```

> Adapt `apiClient` import path + the `res.headers` access depending on whether it's fetch or axios.

### Task 8.2: useSearchUrlState hook (URL ↔ filter sync)

**Files:**
- Create: `frontend/src/modules/search/hooks/useSearchUrlState.ts`

- [ ] **Step 8.2.1:** Create `frontend/src/modules/search/hooks/useSearchUrlState.ts`:

```typescript
'use client';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import type { SearchFilters, SearchSortOption } from '../types/search.types';

export function useSearchUrlState(): {
  filters: SearchFilters;
  setFilters: (patch: Partial<SearchFilters>) => void;
  clearAll: () => void;
} {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const filters: SearchFilters = useMemo(() => ({
    q: params.get('q') ?? '',
    category: params.get('category') ?? undefined,
    minPrice: params.get('minPrice') ? Number(params.get('minPrice')) : undefined,
    maxPrice: params.get('maxPrice') ? Number(params.get('maxPrice')) : undefined,
    rating: params.get('rating') ? Number(params.get('rating')) : undefined,
    shopId: params.get('shopId') ?? undefined,
    isFlashSale: params.get('isFlashSale') ? params.get('isFlashSale') === 'true' : undefined,
    sort: (params.get('sort') ?? undefined) as SearchSortOption | undefined,
  }), [params]);

  const setFilters = useCallback((patch: Partial<SearchFilters>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v == null || v === '' || v === false) {
        next.delete(k);
      } else {
        next.set(k, String(v));
      }
    }
    router.push(`${pathname}?${next.toString()}`);
  }, [router, pathname, params]);

  const clearAll = useCallback(() => {
    const next = new URLSearchParams();
    if (filters.q) next.set('q', filters.q);
    router.push(`${pathname}?${next.toString()}`);
  }, [router, pathname, filters.q]);

  return { filters, setFilters, clearAll };
}
```

### Task 8.3: useInfiniteSearch hook (TanStack infinite query)

**Files:**
- Create: `frontend/src/modules/search/hooks/useInfiniteSearch.ts`

- [ ] **Step 8.3.1:** Create:

```typescript
'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { SearchFilters, SearchPage } from '../types/search.types';
import { searchService } from '../services/searchService';

export function useInfiniteSearch(filters: SearchFilters) {
  return useInfiniteQuery<{ data: SearchPage; degradedHeader: boolean }>({
    queryKey: ['search', filters],
    enabled: filters.q.length > 0,
    initialPageParam: undefined,
    queryFn: ({ pageParam, signal }) =>
      searchService.search(filters, { cursor: pageParam as string | undefined, signal }),
    getNextPageParam: (last) => last.data.nextCursor,
    staleTime: 30_000,
    retry: 1,
  });
}
```

### Task 8.4: useSearchSuggest hook (debounce + abort)

**Files:**
- Create: `frontend/src/modules/search/hooks/useSearchSuggest.ts`

- [ ] **Step 8.4.1:** Create:

```typescript
'use client';
import { useEffect, useRef, useState } from 'react';
import { searchService } from '../services/searchService';
import type { SearchSuggestResponse } from '../types/search.types';

export function useSearchSuggest(query: string, debounceMs = 250) {
  const [data, setData] = useState<SearchSuggestResponse | null>(null);
  const [isLoading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (query.trim().length < 2) {
      setData(null);
      setLoading(false);
      return;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    if (abortRef.current) abortRef.current.abort();

    timerRef.current = setTimeout(async () => {
      const ac = new AbortController();
      abortRef.current = ac;
      setLoading(true);
      try {
        const res = await searchService.suggest(query, ac.signal);
        if (!ac.signal.aborted) setData(res);
      } catch {
        // abort or network — ignore
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    }, debounceMs);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (abortRef.current) abortRef.current.abort();
    };
  }, [query, debounceMs]);

  return { data, isLoading };
}
```

### Task 8.5: SearchBar component

**Files:**
- Create: `frontend/src/modules/search/components/SearchBar.tsx`

- [ ] **Step 8.5.1:** Create. SearchBar manages input state + opens autocomplete on focus + submit navigates to /search:

```tsx
'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { SearchAutocomplete } from './SearchAutocomplete';

export function SearchBar() {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  function submit() {
    if (!value.trim()) return;
    setOpen(false);
    router.push(`/search?q=${encodeURIComponent(value.trim())}`);
  }

  return (
    <div ref={containerRef} className="relative w-full max-w-2xl">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex"
      >
        <input
          type="text"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
          }}
          onFocus={() => value.length > 0 && setOpen(true)}
          placeholder="Tìm sản phẩm..."
          className="flex-1 rounded-l-md border border-r-0 px-4 py-2 outline-none focus:border-orange-500"
        />
        <button
          type="submit"
          className="rounded-r-md bg-orange-500 px-6 py-2 text-white hover:bg-orange-600"
          aria-label="Tìm kiếm"
        >
          🔍
        </button>
      </form>
      {open && value.length >= 2 && (
        <SearchAutocomplete
          query={value}
          onSelectProduct={(slug) => {
            setOpen(false);
            router.push(`/products/${slug}`);
          }}
          onSelectSuggestion={(q) => {
            setOpen(false);
            setValue(q);
            router.push(`/search?q=${encodeURIComponent(q)}`);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
```

### Task 8.6: SearchAutocomplete (hybrid + keyboard nav)

**Files:**
- Create: `frontend/src/modules/search/components/SearchAutocomplete.tsx`

- [ ] **Step 8.6.1:** Create:

```tsx
'use client';
import Image from 'next/image';
import { useEffect, useMemo, useState } from 'react';
import { useSearchSuggest } from '../hooks/useSearchSuggest';

interface Props {
  query: string;
  onSelectProduct: (slug: string) => void;
  onSelectSuggestion: (q: string) => void;
  onClose: () => void;
}

export function SearchAutocomplete({ query, onSelectProduct, onSelectSuggestion, onClose }: Props) {
  const { data, isLoading } = useSearchSuggest(query);
  const [hoverIndex, setHoverIndex] = useState(-1);

  const items = useMemo(() => {
    if (!data) return [] as Array<{ kind: 'product' | 'suggestion'; value: string; data?: any }>;
    return [
      ...data.products.map((p) => ({ kind: 'product' as const, value: p.slug, data: p })),
      ...data.suggestions.map((s) => ({ kind: 'suggestion' as const, value: s })),
    ];
  }, [data]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHoverIndex((i) => Math.min(i + 1, items.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHoverIndex((i) => Math.max(i - 1, -1));
      } else if (e.key === 'Enter' && hoverIndex >= 0) {
        e.preventDefault();
        const item = items[hoverIndex];
        if (item.kind === 'product') onSelectProduct(item.value);
        else onSelectSuggestion(item.value);
      } else if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items, hoverIndex, onSelectProduct, onSelectSuggestion, onClose]);

  if (isLoading) {
    return <div className="absolute z-50 mt-1 w-full rounded-md border bg-white p-4 shadow-lg">Đang tìm…</div>;
  }
  if (!data || items.length === 0) return null;

  return (
    <div className="absolute z-50 mt-1 w-full rounded-md border bg-white shadow-lg">
      {data.products.length > 0 && (
        <div className="p-2">
          <div className="px-2 pb-1 text-xs font-semibold text-gray-500">📦 SẢN PHẨM</div>
          {data.products.map((p, i) => (
            <button
              key={p.productId}
              onMouseEnter={() => setHoverIndex(i)}
              onClick={() => onSelectProduct(p.slug)}
              className={`flex w-full items-center gap-3 rounded px-2 py-2 text-left ${
                hoverIndex === i ? 'bg-orange-50' : ''
              }`}
            >
              <Image src={p.thumbnailUrl} alt={p.name} width={40} height={40} className="rounded" />
              <div className="flex flex-col">
                <span className="line-clamp-1 text-sm">{p.name}</span>
                <span className="text-xs text-orange-600">{p.minPrice.toLocaleString('vi-VN')}đ</span>
              </div>
            </button>
          ))}
        </div>
      )}
      {data.suggestions.length > 0 && (
        <div className="border-t p-2">
          <div className="px-2 pb-1 text-xs font-semibold text-gray-500">🔍 TÌM KIẾM</div>
          {data.suggestions.map((s, i) => {
            const absIndex = data.products.length + i;
            return (
              <button
                key={s}
                onMouseEnter={() => setHoverIndex(absIndex)}
                onClick={() => onSelectSuggestion(s)}
                className={`flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm ${
                  hoverIndex === absIndex ? 'bg-orange-50' : ''
                }`}
              >
                <span className="text-gray-400">🔍</span>
                <span>{s}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
```

### Task 8.7: SearchResultCard (highlight)

**Files:**
- Create: `frontend/src/modules/search/components/SearchResultCard.tsx`

- [ ] **Step 8.7.1:** Create:

```tsx
import Image from 'next/image';
import Link from 'next/link';
import type { SearchResultItem } from '../types/search.types';

interface Props {
  item: SearchResultItem;
}

export function SearchResultCard({ item }: Props) {
  const nameHTML = item.nameHighlight ?? item.name;
  return (
    <Link
      href={`/products/${item.slug}`}
      className="group flex flex-col overflow-hidden rounded-md border hover:shadow-md"
    >
      <div className="relative aspect-square bg-gray-100">
        {item.thumbnailUrl && (
          <Image src={item.thumbnailUrl} alt={item.name} fill className="object-cover" />
        )}
        {item.isFlashSale && (
          <span className="absolute left-2 top-2 rounded bg-red-500 px-2 py-0.5 text-xs text-white">
            Flash Sale
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1 p-2">
        <p
          className="line-clamp-2 text-sm [&_mark]:bg-yellow-200 [&_mark]:px-0.5"
          dangerouslySetInnerHTML={{ __html: nameHTML }}
        />
        <div className="flex items-baseline gap-1">
          <span className="text-base font-semibold text-orange-600">
            {item.minPrice.toLocaleString('vi-VN')}đ
          </span>
          {item.maxPrice > item.minPrice && (
            <span className="text-xs text-gray-500">— {item.maxPrice.toLocaleString('vi-VN')}đ</span>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-gray-500">
          {item.avgRating > 0 && (
            <span>★ {item.avgRating.toFixed(1)} ({item.reviewCount})</span>
          )}
          {item.soldCount > 0 && <span>Đã bán {item.soldCount}</span>}
        </div>
      </div>
    </Link>
  );
}
```

> Security: `dangerouslySetInnerHTML` is safe here because backend strictly emits only `<mark>` tags around literal user query terms (no scripts). If concerned, use a sanitizer like DOMPurify or render highlights via custom string split.

### Task 8.8: SearchFiltersSidebar

**Files:**
- Create: `frontend/src/modules/search/components/SearchFiltersSidebar.tsx`

- [ ] **Step 8.8.1:** Create:

```tsx
'use client';
import type { SearchFacets, SearchFilters } from '../types/search.types';

interface Props {
  facets: SearchFacets | null;
  filters: SearchFilters;
  onChange: (patch: Partial<SearchFilters>) => void;
}

const PRICE_BUCKETS = [
  { label: 'Dưới 1tr', to: 1_000_000 },
  { label: '1tr - 5tr', from: 1_000_000, to: 5_000_000 },
  { label: '5tr - 20tr', from: 5_000_000, to: 20_000_000 },
  { label: 'Trên 20tr', from: 20_000_000 },
] as const;

export function SearchFiltersSidebar({ facets, filters, onChange }: Props) {
  if (!facets) {
    return (
      <aside className="w-64">
        <p className="text-sm text-gray-500">Bộ lọc tạm thời không khả dụng</p>
      </aside>
    );
  }

  return (
    <aside className="w-64 space-y-6">
      <section>
        <h3 className="mb-2 font-semibold">Danh mục</h3>
        {facets.categories.map((c) => (
          <label key={c.categoryId} className="flex items-center gap-2 py-1 text-sm">
            <input
              type="radio"
              name="category"
              checked={filters.category === c.categoryId}
              onChange={() => onChange({ category: c.categoryId })}
            />
            <span className="flex-1">{c.categoryId}</span>
            <span className="text-xs text-gray-400">({c.count})</span>
          </label>
        ))}
        {filters.category && (
          <button
            onClick={() => onChange({ category: undefined })}
            className="text-xs text-orange-600 hover:underline"
          >
            Bỏ chọn
          </button>
        )}
      </section>

      <section>
        <h3 className="mb-2 font-semibold">Giá</h3>
        {PRICE_BUCKETS.map((b, i) => {
          const checked = filters.minPrice === b.from && filters.maxPrice === b.to;
          return (
            <label key={i} className="flex items-center gap-2 py-1 text-sm">
              <input
                type="radio"
                name="price"
                checked={checked}
                onChange={() => onChange({ minPrice: b.from, maxPrice: b.to })}
              />
              <span>{b.label}</span>
            </label>
          );
        })}
        {(filters.minPrice != null || filters.maxPrice != null) && (
          <button
            onClick={() => onChange({ minPrice: undefined, maxPrice: undefined })}
            className="text-xs text-orange-600 hover:underline"
          >
            Bỏ chọn
          </button>
        )}
      </section>

      <section>
        <h3 className="mb-2 font-semibold">Đánh giá</h3>
        {[4, 3, 1].map((r) => (
          <label key={r} className="flex items-center gap-2 py-1 text-sm">
            <input
              type="radio"
              name="rating"
              checked={filters.rating === r}
              onChange={() => onChange({ rating: r })}
            />
            <span>{r}★ trở lên</span>
          </label>
        ))}
        {filters.rating != null && (
          <button
            onClick={() => onChange({ rating: undefined })}
            className="text-xs text-orange-600 hover:underline"
          >
            Bỏ chọn
          </button>
        )}
      </section>
    </aside>
  );
}
```

### Task 8.9: SearchFilterChips + SearchDegradedBanner + SearchEmptyState + SearchSkeleton

**Files:**
- Create: `frontend/src/modules/search/components/SearchFilterChips.tsx`
- Create: `frontend/src/modules/search/components/SearchDegradedBanner.tsx`
- Create: `frontend/src/modules/search/components/SearchEmptyState.tsx`
- Create: `frontend/src/modules/search/components/SearchSkeleton.tsx`

- [ ] **Step 8.9.1:** Create `SearchFilterChips.tsx`:

```tsx
'use client';
import type { SearchFilters } from '../types/search.types';

interface Props {
  filters: SearchFilters;
  onRemove: (patch: Partial<SearchFilters>) => void;
  onClearAll: () => void;
}

export function SearchFilterChips({ filters, onRemove, onClearAll }: Props) {
  const chips: Array<{ key: string; label: string; clear: Partial<SearchFilters> }> = [];

  if (filters.category) {
    chips.push({ key: 'cat', label: filters.category, clear: { category: undefined } });
  }
  if (filters.minPrice != null || filters.maxPrice != null) {
    const lo = filters.minPrice ? `${(filters.minPrice / 1_000_000).toFixed(0)}tr` : '0';
    const hi = filters.maxPrice ? `${(filters.maxPrice / 1_000_000).toFixed(0)}tr` : '∞';
    chips.push({
      key: 'price',
      label: `${lo} - ${hi}`,
      clear: { minPrice: undefined, maxPrice: undefined },
    });
  }
  if (filters.rating != null) {
    chips.push({ key: 'rating', label: `${filters.rating}★+`, clear: { rating: undefined } });
  }

  if (chips.length === 0) return null;

  return (
    <div className="mb-4 flex flex-wrap gap-2">
      {chips.map((c) => (
        <button
          key={c.key}
          onClick={() => onRemove(c.clear)}
          className="rounded-full bg-orange-100 px-3 py-1 text-xs text-orange-800 hover:bg-orange-200"
        >
          {c.label} ×
        </button>
      ))}
      <button onClick={onClearAll} className="text-xs text-gray-500 hover:underline">
        Xoá tất cả filter
      </button>
    </div>
  );
}
```

- [ ] **Step 8.9.2:** Create `SearchDegradedBanner.tsx`:

```tsx
export function SearchDegradedBanner() {
  return (
    <div className="mb-4 rounded-md border-l-4 border-yellow-400 bg-yellow-50 p-3 text-sm text-yellow-800">
      ⚠️ Đang sử dụng chế độ tìm kiếm cơ bản. Kết quả có thể ít chính xác — thử lại sau ít phút.
    </div>
  );
}
```

- [ ] **Step 8.9.3:** Create `SearchEmptyState.tsx`:

```tsx
'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { searchService } from '../services/searchService';
import type { PopularSearch } from '../types/search.types';

interface Props {
  query: string;
  didYouMean?: string | null;
}

export function SearchEmptyState({ query, didYouMean }: Props) {
  const router = useRouter();
  const [popular, setPopular] = useState<PopularSearch[]>([]);

  useEffect(() => {
    searchService.popular().then(setPopular).catch(() => setPopular([]));
  }, []);

  return (
    <div className="flex flex-col items-center gap-6 py-16 text-center">
      <div className="text-6xl">🔍</div>
      <h2 className="text-lg font-semibold">Không tìm thấy kết quả cho &laquo;{query}&raquo;</h2>
      {didYouMean && (
        <p>
          Có phải bạn tìm:{' '}
          <button
            onClick={() => router.push(`/search?q=${encodeURIComponent(didYouMean)}`)}
            className="text-orange-600 hover:underline"
          >
            {didYouMean}
          </button>
          ?
        </p>
      )}
      <p className="text-sm text-gray-500">
        Hãy thử từ khoá khác hoặc xem các tìm kiếm phổ biến
      </p>
      {popular.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2">
          {popular.slice(0, 10).map((p) => (
            <button
              key={p.query}
              onClick={() => router.push(`/search?q=${encodeURIComponent(p.query)}`)}
              className="rounded-full bg-gray-100 px-3 py-1 text-sm hover:bg-gray-200"
            >
              {p.query}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 8.9.4:** Create `SearchSkeleton.tsx`:

```tsx
export function SearchSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="overflow-hidden rounded-md border">
          <div className="aspect-square animate-pulse bg-gray-200" />
          <div className="space-y-2 p-2">
            <div className="h-3 w-full animate-pulse rounded bg-gray-200" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-gray-200" />
          </div>
        </div>
      ))}
    </div>
  );
}
```

### Task 8.10: SearchMobileFilterDrawer

**Files:**
- Create: `frontend/src/modules/search/components/SearchMobileFilterDrawer.tsx`

- [ ] **Step 8.10.1:** Create using existing Drawer/Sheet primitive. Inspect:

```bash
find frontend/src -name "Sheet*" -o -name "Drawer*" | head
```

If a Sheet component exists, use it:

```tsx
'use client';
import { useState } from 'react';
import { SearchFiltersSidebar } from './SearchFiltersSidebar';
import type { SearchFacets, SearchFilters } from '../types/search.types';

interface Props {
  facets: SearchFacets | null;
  filters: SearchFilters;
  onChange: (patch: Partial<SearchFilters>) => void;
}

export function SearchMobileFilterDrawer({ facets, filters, onChange }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-4 right-4 z-30 rounded-full bg-orange-500 px-4 py-3 text-white shadow-lg lg:hidden"
      >
        Bộ lọc
      </button>
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setOpen(false)}
        >
          <div
            className="absolute bottom-0 left-0 right-0 max-h-[80vh] overflow-auto rounded-t-xl bg-white p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setOpen(false)}
              className="float-right text-2xl"
              aria-label="Đóng"
            >
              ×
            </button>
            <h2 className="mb-4 text-lg font-semibold">Bộ lọc</h2>
            <SearchFiltersSidebar
              facets={facets}
              filters={filters}
              onChange={(patch) => {
                onChange(patch);
                setOpen(false);
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}
```

### Task 8.11: PopularSearchesWidget (homepage)

**Files:**
- Create: `frontend/src/modules/search/components/PopularSearchesWidget.tsx`

- [ ] **Step 8.11.1:** Create:

```tsx
'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { searchService } from '../services/searchService';
import type { PopularSearch } from '../types/search.types';

export function PopularSearchesWidget() {
  const router = useRouter();
  const [items, setItems] = useState<PopularSearch[]>([]);

  useEffect(() => {
    searchService.popular().then(setItems).catch(() => setItems([]));
  }, []);

  if (items.length === 0) return null;

  return (
    <section className="my-8">
      <h2 className="mb-3 text-lg font-semibold">Tìm kiếm phổ biến</h2>
      <div className="flex flex-wrap gap-2">
        {items.slice(0, 10).map((p) => (
          <button
            key={p.query}
            onClick={() => router.push(`/search?q=${encodeURIComponent(p.query)}`)}
            className="rounded-full bg-gray-100 px-4 py-1.5 text-sm hover:bg-orange-50 hover:text-orange-600"
          >
            🔍 {p.query}
          </button>
        ))}
      </div>
    </section>
  );
}
```

### Task 8.12: SearchPage layout (assemble all)

**Files:**
- Create: `frontend/src/modules/search/components/SearchPage.tsx`
- Create: `frontend/src/app/search/page.tsx`
- Create: `frontend/src/modules/search/index.ts`

- [ ] **Step 8.12.1:** Create `frontend/src/modules/search/components/SearchPage.tsx`:

```tsx
'use client';
import { Fragment, useEffect, useRef } from 'react';
import { useInfiniteSearch } from '../hooks/useInfiniteSearch';
import { useSearchUrlState } from '../hooks/useSearchUrlState';
import { SearchFiltersSidebar } from './SearchFiltersSidebar';
import { SearchFilterChips } from './SearchFilterChips';
import { SearchResultCard } from './SearchResultCard';
import { SearchDegradedBanner } from './SearchDegradedBanner';
import { SearchEmptyState } from './SearchEmptyState';
import { SearchSkeleton } from './SearchSkeleton';
import { SearchMobileFilterDrawer } from './SearchMobileFilterDrawer';

export function SearchPage() {
  const { filters, setFilters, clearAll } = useSearchUrlState();
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } = useInfiniteSearch(filters);

  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasNextPage) return;
    const obs = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && !isFetchingNextPage) fetchNextPage();
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const pages = data?.pages ?? [];
  const allItems = pages.flatMap((p) => p.data.items);
  const facets = pages[0]?.data.facets ?? null;
  const degraded = pages[0]?.data.degraded ?? false;
  const didYouMean = pages[0]?.data.didYouMean ?? null;
  const totalEstimate = pages[0]?.data.totalEstimate ?? 0;

  return (
    <div className="container mx-auto px-4 py-6">
      {degraded && <SearchDegradedBanner />}

      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">
          Kết quả cho &laquo;{filters.q}&raquo;{' '}
          <span className="text-sm text-gray-500">({totalEstimate}+ sản phẩm)</span>
        </h1>
        <select
          value={filters.sort ?? 'relevance'}
          onChange={(e) => setFilters({ sort: e.target.value as never })}
          className="rounded border px-2 py-1 text-sm"
        >
          <option value="relevance">Liên quan</option>
          <option value="sold">Bán chạy</option>
          <option value="price_asc">Giá thấp → cao</option>
          <option value="price_desc">Giá cao → thấp</option>
          <option value="newest">Mới nhất</option>
          <option value="rating">Đánh giá</option>
        </select>
      </div>

      <SearchFilterChips filters={filters} onRemove={setFilters} onClearAll={clearAll} />

      <div className="flex gap-6">
        <div className="hidden lg:block">
          <SearchFiltersSidebar facets={facets} filters={filters} onChange={setFilters} />
        </div>

        <div className="flex-1">
          {isLoading ? (
            <SearchSkeleton />
          ) : allItems.length === 0 ? (
            <SearchEmptyState query={filters.q} didYouMean={didYouMean} />
          ) : (
            <Fragment>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {allItems.map((item) => (
                  <SearchResultCard key={item.productId} item={item} />
                ))}
              </div>
              <div ref={sentinelRef} className="py-8 text-center text-sm text-gray-500">
                {isFetchingNextPage
                  ? 'Đang tải...'
                  : hasNextPage
                  ? 'Cuộn xuống để xem thêm'
                  : 'Đã hết kết quả'}
              </div>
            </Fragment>
          )}
        </div>
      </div>

      <SearchMobileFilterDrawer facets={facets} filters={filters} onChange={setFilters} />
    </div>
  );
}
```

- [ ] **Step 8.12.2:** Create `frontend/src/app/search/page.tsx`:

```tsx
import { Suspense } from 'react';
import { SearchPage } from '@/modules/search/components/SearchPage';

export default function Page() {
  return (
    <Suspense fallback={<div className="container mx-auto p-8">Đang tải…</div>}>
      <SearchPage />
    </Suspense>
  );
}
```

- [ ] **Step 8.12.3:** Create `frontend/src/modules/search/index.ts` barrel:

```typescript
export { SearchBar } from './components/SearchBar';
export { SearchPage } from './components/SearchPage';
export { PopularSearchesWidget } from './components/PopularSearchesWidget';
export { searchService } from './services/searchService';
export * from './types/search.types';
```

### Task 8.13: Mount SearchBar in global Header

**Files:**
- Modify: `frontend/src/components/layouts/Header.tsx` (or wherever Header lives)

- [ ] **Step 8.13.1:** Locate Header component:

```bash
find frontend/src -name "Header*.tsx" -o -name "Navbar*.tsx" -o -name "TopBar*.tsx" | head
```

- [ ] **Step 8.13.2:** Open the Header. Inside the header layout, add SearchBar in the middle section (after logo, before user menu):

```tsx
import { SearchBar } from '@/modules/search';

// In JSX:
<header className="sticky top-0 z-40 bg-white shadow">
  <div className="container mx-auto flex items-center gap-4 px-4 py-2">
    {/* existing logo */}
    <div className="flex-1">
      <SearchBar />
    </div>
    {/* existing user menu */}
  </div>
</header>
```

### Task 8.14: Mount PopularSearchesWidget on homepage

**Files:**
- Modify: `frontend/src/app/page.tsx`

- [ ] **Step 8.14.1:** Open homepage. After hero/banner section, add:

```tsx
import { PopularSearchesWidget } from '@/modules/search';

// In JSX, after hero:
<PopularSearchesWidget />
```

### Task 8.15: End-of-Slice 8 verification

- [ ] **Step 8.15.1:** Verify TS + manual UI test:

```bash
cd frontend && pnpm exec tsc --noEmit
pnpm dev
# Open http://localhost:3000
# - Verify SearchBar visible in header on every page
# - Type "iphone" - autocomplete dropdown appears
# - Submit - navigate to /search?q=iphone
# - Try filters, infinite scroll, mobile viewport
```

Run through E2E scenarios in `docs/superpowers/plans/2026-05-14-phase-11-test-scenarios.md` (created in Slice 9 below).

- [ ] **Step 8.15.2:** SKIP commit.

---

## Slice 9 — Smoke Test Scripts + Test Scenarios Doc

**Goal:** Write the 12 smoke scripts referenced in spec section 8.1, plus a separate test-scenarios markdown file for manual E2E.

### Task 9.1: Create smoke script directory + 01 script

**Files:**
- Create: `backend/scripts/phase11-smoke/01-index-bootstrap.ts`

- [ ] **Step 9.1.1:** Create directory:

```bash
mkdir -p backend/scripts/phase11-smoke
```

- [ ] **Step 9.1.2:** Create `backend/scripts/phase11-smoke/01-index-bootstrap.ts`:

```typescript
import { Client } from '@elastic/elasticsearch';

async function main() {
  const es = new Client({ node: process.env.ELASTICSEARCH_NODE ?? 'http://localhost:9200' });

  const aliasExists = await es.indices.existsAlias({ name: 'products' });
  if (!aliasExists) {
    console.error('❌ FAIL: alias "products" missing');
    process.exit(1);
  }

  const mapping = await es.indices.getMapping({ index: 'products' });
  const indices = Object.keys(mapping);
  if (indices.length === 0) {
    console.error('❌ FAIL: no physical index behind alias');
    process.exit(1);
  }

  const nameProps = (mapping[indices[0]].mappings.properties as any)?.name;
  if (nameProps?.analyzer !== 'vi_analyzer') {
    console.error(`❌ FAIL: name analyzer is ${nameProps?.analyzer}, expected vi_analyzer`);
    process.exit(1);
  }

  console.log(`✅ PASS — alias 'products' → ${indices[0]}, vi_analyzer mapped`);
  process.exit(0);
}

main().catch((e) => {
  console.error('❌ FAIL', e);
  process.exit(1);
});
```

Run:
```bash
cd backend && pnpm exec tsx scripts/phase11-smoke/01-index-bootstrap.ts
```

### Task 9.2: Create remaining 11 smoke scripts

> Pattern: each script imports needed clients, performs API/ES/DB calls, asserts, prints PASS/FAIL with exit code.

- [ ] **Step 9.2.1:** Write `02-bulk-backfill.ts` — Trigger admin reindex `fullBackfill: true`, then assert ES count ≥ Postgres count.

```typescript
import axios from 'axios';
import { Client } from '@elastic/elasticsearch';
import { PrismaClient } from '../../src/generated/prisma/client';

async function main() {
  const adminToken = process.env.ADMIN_TOKEN!;
  await axios.post(
    'http://localhost:8000/admin/search/reindex',
    { fullBackfill: true },
    { headers: { Authorization: `Bearer ${adminToken}` } },
  );

  await new Promise((r) => setTimeout(r, 5000));

  const es = new Client({ node: 'http://localhost:9200' });
  const esCount = await es.count({ index: 'products' });

  const prisma = new PrismaClient();
  const pgCount = await prisma.productView.count({ where: { isDeleted: false } });
  await prisma.$disconnect();

  if (esCount.count < pgCount) {
    console.error(`❌ FAIL: ES ${esCount.count} < PG ${pgCount}`);
    process.exit(1);
  }
  console.log(`✅ PASS — ES ${esCount.count} ≥ PG ${pgCount}`);
  process.exit(0);
}

main().catch((e) => {
  console.error('❌ FAIL', e);
  process.exit(1);
});
```

- [ ] **Step 9.2.2:** Write `03-sync-event.ts` — POST /products with unique name, wait 5s, GET /search?q=<name>, assert 1 result.

```typescript
import axios from 'axios';
import { Client } from '@elastic/elasticsearch';

async function main() {
  const token = process.env.SELLER_TOKEN!;
  const unique = `Smoke ${Date.now()}`;
  const createRes = await axios.post(
    'http://localhost:8000/products',
    { name: unique /* ... required fields */ },
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const productId = createRes.data.id;

  const t0 = Date.now();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const res = await axios.get(`http://localhost:8000/search?q=${encodeURIComponent(unique)}`);
    if (res.data.items.some((it: any) => it.productId === productId)) {
      const lag = Date.now() - t0;
      console.log(`✅ PASS — lag=${lag}ms`);
      process.exit(0);
    }
  }
  console.error('❌ FAIL: product not visible in search within 10s');
  process.exit(1);
}

main().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
```

- [ ] **Step 9.2.3:** Write `04-search-basic.ts`:

```typescript
import axios from 'axios';

async function main() {
  const t0 = Date.now();
  const res = await axios.get('http://localhost:8000/search?q=iphone');
  const dur = Date.now() - t0;

  if (!res.data.items || res.data.items.length === 0) {
    console.error('❌ FAIL: no items'); process.exit(1);
  }
  if (dur > 500) {
    console.error(`❌ FAIL: latency ${dur}ms > 500ms`); process.exit(1);
  }
  console.log(`✅ PASS — ${res.data.items.length} items in ${dur}ms`);
  process.exit(0);
}
main().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
```

- [ ] **Step 9.2.4:** Write `05-search-facets.ts` — search with category + price filter, assert facets present + filter applied.

```typescript
import axios from 'axios';

async function main() {
  const res = await axios.get(
    'http://localhost:8000/search?q=iphone&minPrice=10000000&maxPrice=50000000',
  );
  if (!res.data.facets) { console.error('❌ FAIL: facets null'); process.exit(1); }
  if (!res.data.facets.priceRanges || res.data.facets.priceRanges.length === 0) {
    console.error('❌ FAIL: priceRanges missing'); process.exit(1);
  }
  for (const it of res.data.items) {
    if (it.minPrice < 10_000_000 || it.minPrice > 50_000_000) {
      console.error(`❌ FAIL: item ${it.productId} price ${it.minPrice} outside filter`);
      process.exit(1);
    }
  }
  console.log(`✅ PASS — ${res.data.items.length} items, ${res.data.facets.priceRanges.length} price facets`);
  process.exit(0);
}
main().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
```

- [ ] **Step 9.2.5:** Write `06-search-vietnamese.ts`:

```typescript
import axios from 'axios';

async function main() {
  const r1 = await axios.get('http://localhost:8000/search?q=' + encodeURIComponent('Điện Thoại'));
  const r2 = await axios.get('http://localhost:8000/search?q=' + encodeURIComponent('dien thoai'));

  const ids1 = new Set(r1.data.items.map((i: any) => i.productId));
  const ids2 = new Set(r2.data.items.map((i: any) => i.productId));

  if (ids1.size === 0 || ids2.size === 0) {
    console.error('❌ FAIL: empty results'); process.exit(1);
  }

  const overlap = [...ids1].filter((id) => ids2.has(id)).length;
  const minSize = Math.min(ids1.size, ids2.size);
  if (overlap / minSize < 0.8) {
    console.error(`❌ FAIL: overlap ratio ${overlap}/${minSize} < 80%`); process.exit(1);
  }
  console.log(`✅ PASS — overlap ${overlap}/${minSize}`);
  process.exit(0);
}
main().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
```

- [ ] **Step 9.2.6:** Write `07-autocomplete.ts`:

```typescript
import axios from 'axios';

async function main() {
  const res = await axios.get('http://localhost:8000/search/suggest?q=iph');
  if (!Array.isArray(res.data.products) || !Array.isArray(res.data.suggestions)) {
    console.error('❌ FAIL: response shape'); process.exit(1);
  }
  if (res.data.products.length === 0 && res.data.suggestions.length === 0) {
    console.error('❌ FAIL: empty'); process.exit(1);
  }
  console.log(`✅ PASS — ${res.data.products.length} products + ${res.data.suggestions.length} suggestions`);
  process.exit(0);
}
main().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
```

- [ ] **Step 9.2.7:** Write `08-typo-fuzzy.ts`:

```typescript
import axios from 'axios';

async function main() {
  const res = await axios.get('http://localhost:8000/search?q=iphine');
  // Either fuzzy matched OR did-you-mean returned
  const hasResults = res.data.items.length > 0;
  const hasSuggestion = res.data.didYouMean === 'iphone';
  if (!hasResults && !hasSuggestion) {
    console.error('❌ FAIL: no fuzzy match nor suggestion'); process.exit(1);
  }
  console.log(`✅ PASS — items=${res.data.items.length} didYouMean=${res.data.didYouMean}`);
  process.exit(0);
}
main().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
```

- [ ] **Step 9.2.8:** Write `09-circuit-breaker.ts`:

```typescript
import axios from 'axios';
import { execSync } from 'child_process';

async function main() {
  console.log('Stopping ES...');
  execSync('docker compose stop elasticsearch', { stdio: 'inherit' });

  await new Promise((r) => setTimeout(r, 30_000));

  const res = await axios.get('http://localhost:8000/search?q=iphone', {
    validateStatus: () => true,
  });

  console.log('Starting ES back...');
  execSync('docker compose start elasticsearch', { stdio: 'inherit' });

  if (res.status !== 200) { console.error('❌ FAIL: status', res.status); process.exit(1); }
  if (!res.data.degraded || res.data.backend !== 'postgres-fts') {
    console.error('❌ FAIL: not degraded fallback', res.data);
    process.exit(1);
  }
  console.log(`✅ PASS — degraded fallback returned ${res.data.items.length} items`);
  process.exit(0);
}
main().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
```

- [ ] **Step 9.2.9:** Write `10-rate-limit.ts`:

```typescript
import axios from 'axios';

async function main() {
  const results = await Promise.all(
    Array.from({ length: 70 }).map((_, i) =>
      axios
        .get(`http://localhost:8000/search?q=test${i}`, { validateStatus: () => true })
        .then((r) => r.status),
    ),
  );

  const ok = results.filter((s) => s === 200).length;
  const tooMany = results.filter((s) => s === 429).length;
  if (tooMany < 5) {
    console.error(`❌ FAIL: only ${tooMany} got 429; rate-limit not engaging`);
    process.exit(1);
  }
  console.log(`✅ PASS — ${ok} OK + ${tooMany} 429`);
  process.exit(0);
}
main().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
```

- [ ] **Step 9.2.10:** Write `11-reindex-zero-downtime.ts`:

```typescript
import axios from 'axios';

async function main() {
  const adminToken = process.env.ADMIN_TOKEN!;
  let zeroResultCount = 0;
  let totalChecks = 0;
  let done = false;

  const monitor = (async () => {
    while (!done) {
      totalChecks++;
      const r = await axios.get('http://localhost:8000/search?q=iphone');
      if (r.data.items.length === 0) zeroResultCount++;
      await new Promise((res) => setTimeout(res, 250));
    }
  })();

  await axios.post(
    'http://localhost:8000/admin/search/reindex',
    {},
    { headers: { Authorization: `Bearer ${adminToken}` } },
  );

  await new Promise((r) => setTimeout(r, 2000));
  done = true;
  await monitor;

  if (zeroResultCount > 0) {
    console.error(`❌ FAIL: ${zeroResultCount}/${totalChecks} reads returned 0 results during reindex`);
    process.exit(1);
  }
  console.log(`✅ PASS — 0 zero-result reads across ${totalChecks} checks`);
  process.exit(0);
}
main().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
```

- [ ] **Step 9.2.11:** Write `12-dlq-replay.ts`:

```typescript
import axios from 'axios';

async function main() {
  const adminToken = process.env.ADMIN_TOKEN!;

  const sizeBefore = await axios.get('http://localhost:8000/admin/search/dlq/size', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  console.log(`DLQ size before: ${sizeBefore.data.size}`);

  const replay = await axios.post(
    'http://localhost:8000/admin/search/dlq/replay',
    {},
    { headers: { Authorization: `Bearer ${adminToken}` } },
  );
  console.log(`Replayed: ${replay.data.replayed}`);

  const sizeAfter = await axios.get('http://localhost:8000/admin/search/dlq/size', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  if (sizeAfter.data.size > 0) {
    console.error(`❌ FAIL: DLQ size after replay = ${sizeAfter.data.size}`);
    process.exit(1);
  }
  console.log(`✅ PASS — replayed ${replay.data.replayed}, DLQ empty`);
  process.exit(0);
}
main().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
```

- [ ] **Step 9.2.12:** Add npm scripts to `backend/package.json`:

```json
{
  "scripts": {
    "smoke:phase11:01": "tsx scripts/phase11-smoke/01-index-bootstrap.ts",
    "smoke:phase11:02": "tsx scripts/phase11-smoke/02-bulk-backfill.ts",
    "smoke:phase11:03": "tsx scripts/phase11-smoke/03-sync-event.ts",
    "smoke:phase11:04": "tsx scripts/phase11-smoke/04-search-basic.ts",
    "smoke:phase11:05": "tsx scripts/phase11-smoke/05-search-facets.ts",
    "smoke:phase11:06": "tsx scripts/phase11-smoke/06-search-vietnamese.ts",
    "smoke:phase11:07": "tsx scripts/phase11-smoke/07-autocomplete.ts",
    "smoke:phase11:08": "tsx scripts/phase11-smoke/08-typo-fuzzy.ts",
    "smoke:phase11:09": "tsx scripts/phase11-smoke/09-circuit-breaker.ts",
    "smoke:phase11:10": "tsx scripts/phase11-smoke/10-rate-limit.ts",
    "smoke:phase11:11": "tsx scripts/phase11-smoke/11-reindex-zero-downtime.ts",
    "smoke:phase11:12": "tsx scripts/phase11-smoke/12-dlq-replay.ts",
    "smoke:phase11:all": "tsx scripts/phase11-smoke/run-all.ts"
  }
}
```

Optionally create `run-all.ts` that imports + runs each in sequence.

### Task 9.3: End-of-Slice 9 verification

- [ ] **Step 9.3.1:** Run each smoke:

```bash
cd backend
pnpm smoke:phase11:01
pnpm smoke:phase11:04
pnpm smoke:phase11:06
# ... ideally all 12 pass
```

- [ ] **Step 9.3.2:** SKIP commit.

---

## Final Verification

- [ ] All 9 slices verified individually
- [ ] `cd backend && pnpm exec tsc --noEmit` clean
- [ ] `cd frontend && pnpm exec tsc --noEmit` clean
- [ ] Smoke tests 01-12 all PASS
- [ ] Manual E2E scenarios 1-14 from `test-scenarios.md` all PASS
- [ ] DLQ steady-state size = 0
- [ ] Cache hit rate > 50% on repeated queries
- [ ] Latency P99 < 500ms on /search

---

## Notes for Subagent Driver

1. **DO NOT COMMIT CODE.** User reviews all code changes manually. Commit only when user explicitly approves.
2. Each slice should be runnable as 1 fresh subagent (state is in files, not session).
3. If a task references field/method/table name that doesn't match real schema (e.g. `ProductDetailView` vs `ProductView`), the subagent should inspect actual schema first and adapt.
4. When in doubt about existing patterns (apiClient style, throttler config, RabbitMQ binding), the subagent should grep the codebase first and follow existing conventions before adding new ones.
5. Migration changes go through `audit-migration` skill before applying.

