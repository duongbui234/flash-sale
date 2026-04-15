# Phase 11: Search & Discovery — Elasticsearch 8

> **DEP:** Phase 5.6 (CQRS ProductDetailView — DONE)
> **Stack:** NestJS, Prisma, PostgreSQL, Elasticsearch 8, Kibana 8, Docker Compose
> **Patterns:** Event-driven Sync, Faceted Search, Completion Suggester, Cursor Pagination (search_after)

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích, phân tích bên ngoài code bằng tiếng Việt.

---

## Mục lục

1. [11.1 Elasticsearch Setup (Docker + NestJS)](#111-elasticsearch-setup-docker--nestjs)
2. [11.2 Product Index Mapping](#112-product-index-mapping)
3. [11.3 Data Sync (Event-driven)](#113-data-sync-event-driven)
4. [11.4 Search API](#114-search-api)
5. [11.5 Faceted Search (Aggregations)](#115-faceted-search-aggregations)
6. [Danh sách file & Thứ tự triển khai](#danh-sách-file--thứ-tự-triển-khai)
7. [Pitfalls & Gotchas](#pitfalls--gotchas)
8. [Interview HOT Questions](#interview-hot-questions)

---

## Bối cảnh kiến trúc

### Tại sao cần Elasticsearch khi đã có PostgreSQL full-text search?

| Tiêu chí | PostgreSQL FTS | Elasticsearch |
|---|---|---|
| **Relevance scoring** | Cơ bản (ts_rank) | BM25 + custom boosting + function_score |
| **Vietnamese tokenization** | Cần extension `unaccent` + custom dictionary | ICU plugin tích hợp sẵn, hỗ trợ Unicode tốt |
| **Faceted search** | Nhiều COUNT query riêng biệt → chậm | Aggregations chạy song song trong 1 request |
| **Autocomplete** | LIKE '%keyword%' → full scan | Completion suggester, edge ngram → O(1) |
| **Fuzzy search** | Không native | Levenshtein distance tích hợp sẵn |
| **Dynamic attributes** | Khó query nested JSON hiệu quả | Nested fields + nested aggregations |
| **Performance @1M docs** | 50-200ms full-text | 5-20ms full-text |

**Kết luận**: PostgreSQL phù hợp cho structured query (exact match, range). Elasticsearch phù hợp cho **unstructured search** (full-text, fuzzy, autocomplete, faceted).

### Luồng dữ liệu tổng quan

```
┌─────────────────────┐
│    Write Side        │
│ (Product, Inventory, │
│  Review, FlashSale)  │
└──────────┬──────────┘
           │ emit events
           ▼
┌──────────────────────┐        ┌──────────────────────┐
│  ProductDetailView   │        │  SearchSyncService   │
│  (PostgreSQL - CQRS) │───────→│  (Event Listener)    │
└──────────────────────┘  read  └──────────┬───────────┘
                                           │ index/update
                                ┌──────────▼───────────┐
                                │  Elasticsearch 8     │
                                │  Index: products     │
                                └──────────┬───────────┘
                                           │ search
                                ┌──────────▼───────────┐
                                │  SearchService (API) │
                                └──────────────────────┘
```

**Điểm quan trọng**: SearchSyncService đọc từ `ProductDetailView` (đã denormalized), **KHÔNG** đọc từ normalized tables — tránh duplicate aggregate logic, giữ single source of truth cho read model.

---

## 11.1 Elasticsearch Setup (Docker + NestJS)

### 11.1.1 Docker Compose — Thêm Elasticsearch 8 + Kibana 8

**File**: `docker-compose.yml` — SỬA (thêm 2 services + 1 volume)

ES 8 mặc định bật **security** (TLS, authentication). Dev local **tắt security** để đơn giản hóa.

```yaml
  # 5. Elasticsearch 8 — Full-text Search Engine
  elasticsearch:
    build:
      context: ./docker/elasticsearch
      dockerfile: Dockerfile
    container_name: flashsale_elasticsearch
    restart: always
    environment:
      - discovery.type=single-node
      - xpack.security.enabled=false
      - xpack.security.enrollment.enabled=false
      - xpack.security.http.ssl.enabled=false
      - xpack.security.transport.ssl.enabled=false
      - ES_JAVA_OPTS=-Xms512m -Xmx512m
    ports:
      - "9200:9200"
    volumes:
      - elasticsearch_data:/usr/share/elasticsearch/data
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:9200/_cluster/health || exit 1"]
      interval: 10s
      timeout: 5s
      retries: 10
    ulimits:
      memlock:
        soft: -1
        hard: -1

  # 6. Kibana 8 — ES visualization & index management
  kibana:
    image: docker.elastic.co/kibana/kibana:8.13.4
    container_name: flashsale_kibana
    restart: always
    environment:
      - ELASTICSEARCH_HOSTS=http://elasticsearch:9200
    ports:
      - "5601:5601"
    depends_on:
      elasticsearch:
        condition: service_healthy
```

**File**: `docker/elasticsearch/Dockerfile` — MỚI (cài ICU plugin cho Vietnamese)

```dockerfile
FROM docker.elastic.co/elasticsearch/elasticsearch:8.13.4
RUN bin/elasticsearch-plugin install --batch analysis-icu
```

Thêm volume: `elasticsearch_data:` vào section `volumes`.

### 11.1.2 Cài đặt dependencies

```bash
cd backend && npm install @nestjs/elasticsearch @elastic/elasticsearch
```

### 11.1.3 Core Elasticsearch Module

**File**: `backend/src/core/search/elasticsearch.module.ts` — NEW

```typescript
import { Global, Module } from '@nestjs/common';
import { ElasticsearchModule as NestElasticsearchModule } from '@nestjs/elasticsearch';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { CoreElasticsearchService } from './elasticsearch.service';

@Global()
@Module({
    imports: [
        NestElasticsearchModule.registerAsync({
            imports: [ConfigModule],
            useFactory: (configService: ConfigService) => ({
                node: configService.get<string>('ELASTICSEARCH_NODE') || 'http://localhost:9200',
                ...(configService.get<string>('ELASTICSEARCH_USERNAME') && {
                    auth: {
                        username: configService.get<string>('ELASTICSEARCH_USERNAME')!,
                        password: configService.get<string>('ELASTICSEARCH_PASSWORD')!,
                    },
                }),
                maxRetries: 3,
                requestTimeout: 30000,
                sniffOnStart: false,
            }),
            inject: [ConfigService],
        }),
    ],
    providers: [CoreElasticsearchService],
    exports: [CoreElasticsearchService, NestElasticsearchModule],
})
export class CoreElasticsearchModule {}
```

`@Global()` vì search là cross-cutting concern — nhiều module cần access ES.

### 11.1.4 Core Elasticsearch Service

**File**: `backend/src/core/search/elasticsearch.service.ts` — NEW

Wrap ES client với error handling, logging, helper methods. Tách riêng khỏi business logic để dễ test.

```typescript
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ElasticsearchService } from '@nestjs/elasticsearch';
import { IndicesCreateRequest, SearchRequest, SearchResponse, BulkRequest, BulkResponse } from '@elastic/elasticsearch/lib/api/types';

@Injectable()
export class CoreElasticsearchService implements OnModuleInit {
    private readonly logger = new Logger(CoreElasticsearchService.name);

    constructor(private readonly esService: ElasticsearchService) {}

    async onModuleInit(): Promise<void> {
        try {
            const health = await this.esService.cluster.health();
            this.logger.log(`Elasticsearch connected: cluster=${health.cluster_name}, status=${health.status}`);
        } catch (error) {
            this.logger.warn('Elasticsearch is not reachable. Search features will be unavailable.',
                error instanceof Error ? error.message : error);
        }
    }

    /** Create index with mapping if it doesn't exist. Idempotent. */
    async createIndexIfNotExists(params: IndicesCreateRequest): Promise<boolean> {
        const exists = await this.esService.indices.exists({ index: params.index });
        if (exists) return false;
        await this.esService.indices.create(params);
        this.logger.log(`Index "${params.index}" created successfully`);
        return true;
    }

    /** Index a single document (create or replace). */
    async indexDocument<T extends Record<string, unknown>>(index: string, id: string, document: T): Promise<void> {
        await this.esService.index({ index, id, document, refresh: false });
    }

    /** Partial update a document (merge fields). */
    async updateDocument(index: string, id: string, doc: Record<string, unknown>): Promise<void> {
        await this.esService.update({ index, id, doc, doc_as_upsert: true, refresh: false });
    }

    /** Delete a document by ID. Silently ignores 404. */
    async deleteDocument(index: string, id: string): Promise<void> {
        try {
            await this.esService.delete({ index, id, refresh: false });
        } catch (error: any) {
            if (error?.statusCode === 404) return; // Already deleted
            throw error;
        }
    }

    /** Bulk index/update/delete. Returns success/failure counts. */
    async bulk(params: BulkRequest): Promise<{ successful: number; failed: number; errors: string[] }> {
        const result: BulkResponse = await this.esService.bulk(params);
        const errors: string[] = [];
        let failed = 0;
        if (result.errors) {
            for (const item of result.items) {
                const op = item.index || item.update || item.delete;
                if (op?.error) { failed++; errors.push(`${op._id}: ${op.error.reason}`); }
            }
        }
        return { successful: result.items.length - failed, failed, errors };
    }

    /** Execute a search query. Returns raw ES SearchResponse. */
    async search<T = unknown>(params: SearchRequest): Promise<SearchResponse<T>> {
        return await this.esService.search<T>(params);
    }

    /** Force refresh — make recent changes searchable immediately. */
    async refreshIndex(index: string): Promise<void> {
        await this.esService.indices.refresh({ index });
    }

    async count(index: string): Promise<number> {
        return (await this.esService.count({ index })).count;
    }

    async deleteIndex(index: string): Promise<void> {
        const exists = await this.esService.indices.exists({ index });
        if (exists) await this.esService.indices.delete({ index });
    }
}
```

---

## 11.2 Product Index Mapping

### 11.2.1 Vietnamese Analyzer

Tiếng Việt cần xử lý đặc biệt:
1. **Dấu thanh**: "điện thoại" ≠ "dien thoai" → cần **ICU folding** để normalize
2. **Unicode segmentation**: `icu_tokenizer` hỗ trợ tách từ Unicode chính xác

`icu_folding` filter: "điện" → "dien" (bỏ dấu) → search "dien thoai" match "điện thoại".

### 11.2.2 Index Mapping Definition

**File**: `backend/src/modules/search/search-index.mapping.ts` — NEW

```typescript
import { IndicesCreateRequest } from '@elastic/elasticsearch/lib/api/types';

export const PRODUCT_INDEX = 'products';

export const PRODUCT_INDEX_MAPPING: IndicesCreateRequest = {
    index: PRODUCT_INDEX,
    settings: {
        number_of_shards: 1,     // Dev: 1 shard. Production: 3-5
        number_of_replicas: 0,   // Dev: 0. Production: 1-2
        refresh_interval: '1s',
        analysis: {
            analyzer: {
                vietnamese_analyzer: {
                    type: 'custom',
                    tokenizer: 'icu_tokenizer',
                    filter: ['icu_folding', 'lowercase'],
                },
                vietnamese_search_analyzer: {
                    type: 'custom',
                    tokenizer: 'icu_tokenizer',
                    filter: ['icu_folding', 'lowercase'],
                },
                autocomplete_analyzer: {
                    type: 'custom',
                    tokenizer: 'autocomplete_tokenizer',
                    filter: ['icu_folding', 'lowercase'],
                },
                autocomplete_search_analyzer: {
                    type: 'custom',
                    tokenizer: 'icu_tokenizer',
                    filter: ['icu_folding', 'lowercase'],
                },
            },
            tokenizer: {
                autocomplete_tokenizer: {
                    type: 'edge_ngram', min_gram: 2, max_gram: 15,
                    token_chars: ['letter', 'digit'],
                },
            },
        },
    },
    mappings: {
        dynamic: 'strict', // Reject unknown fields — prevent mapping explosion
        properties: {
            // ─── Text fields (searchable) ─────────────────
            name: {
                type: 'text', analyzer: 'vietnamese_analyzer',
                search_analyzer: 'vietnamese_search_analyzer',
                fields: {
                    autocomplete: { type: 'text', analyzer: 'autocomplete_analyzer', search_analyzer: 'autocomplete_search_analyzer' },
                    keyword: { type: 'keyword', ignore_above: 256 },
                },
            },
            description: { type: 'text', analyzer: 'vietnamese_analyzer', search_analyzer: 'vietnamese_search_analyzer' },
            shopName: { type: 'text', analyzer: 'vietnamese_analyzer', fields: { keyword: { type: 'keyword', ignore_above: 128 } } },
            categoryPath: { type: 'text', analyzer: 'vietnamese_analyzer', fields: { keyword: { type: 'keyword', ignore_above: 512 } } },

            // ─── Keyword fields (filter, aggregate) ───────
            categoryId: { type: 'keyword' },
            shopId: { type: 'keyword' },
            status: { type: 'integer' },

            // ─── Numeric fields ───────────────────────────
            minPrice: { type: 'scaled_float', scaling_factor: 10000 },  // Decimal(19,4)
            maxPrice: { type: 'scaled_float', scaling_factor: 10000 },
            avgRating: { type: 'float' },
            soldCount: { type: 'integer' },
            reviewCount: { type: 'integer' },
            totalStock: { type: 'integer' },
            skuCount: { type: 'integer' },

            // ─── Flash Sale ───────────────────────────────
            isFlashSale: { type: 'boolean' },
            flashSalePrice: { type: 'scaled_float', scaling_factor: 10000, null_value: 0 },
            flashSaleStock: { type: 'integer', null_value: 0 },

            // ─── Nested: SKU Attributes (faceted search) ──
            // Nested giữ ranh giới giữa objects → "Color=Red AND Size=L" chính xác
            skuAttributes: {
                type: 'nested',
                properties: {
                    name: { type: 'keyword' },   // "Color", "Size", "Storage"
                    value: { type: 'keyword' },  // "Red", "XL", "128GB"
                },
            },

            // ─── Metadata ─────────────────────────────────
            thumbnailUrl: { type: 'keyword', index: false },
            createdAt: { type: 'date', format: 'strict_date_optional_time||epoch_millis' },
            updatedAt: { type: 'date', format: 'strict_date_optional_time||epoch_millis' },

            // ─── Completion Suggester ─────────────────────
            suggest: {
                type: 'completion', analyzer: 'vietnamese_analyzer',
                contexts: [{ name: 'category', type: 'category', path: 'categoryId' }],
            },
        },
    },
};
```

**Tại sao `scaled_float` cho price?** ES không có `decimal` type. `scaled_float` lưu internal long int (giá × 10000), chính xác hơn `float` cho tiền tệ.

**Tại sao `nested` cho skuAttributes?** Nếu dùng `object` type (flat), ES merge thành `name: ["Color","Size"], value: ["Red","L"]`. Query `Color=L` sẽ match sai. `nested` giữ ranh giới → chính xác.

---

## 11.3 Data Sync (Event-driven)

### 11.3.1 Chiến lược đồng bộ

| Cách | Ưu | Nhược |
|---|---|---|
| **Dual write** (ghi DB + ES cùng lúc) | Consistent | 2PC problem, ES down = API down |
| **Event-driven** | Non-blocking, resilient | Eventual consistency (vài giây) |
| **CDC** (Debezium/Kafka) | Zero code change | Infra phức tạp |

**Chọn: Event-driven** — phù hợp kiến trúc hiện tại (đã dùng EventEmitter cho ProductDetailView rebuild).

### 11.3.2 SearchSyncService

**File**: `backend/src/modules/search/search-sync.service.ts` — NEW

```typescript
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from 'src/core/database/prisma.service';
import { CoreElasticsearchService } from 'src/core/search/elasticsearch.service';
import { PRODUCT_INDEX, PRODUCT_INDEX_MAPPING } from './search-index.mapping';

@Injectable()
export class SearchSyncService implements OnModuleInit {
    private readonly logger = new Logger(SearchSyncService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly esService: CoreElasticsearchService,
    ) {}

    async onModuleInit(): Promise<void> {
        try {
            await this.esService.createIndexIfNotExists(PRODUCT_INDEX_MAPPING);
        } catch (error) {
            this.logger.warn('Could not initialize ES index. Search unavailable until ES is reachable.');
        }
    }

    /** Read ProductDetailView and index to ES. Remove if deleted/inactive. */
    async indexProduct(productId: string): Promise<void> {
        const view = await this.prisma.productDetailView.findUnique({ where: { id: productId } });

        if (!view || view.deleted !== 0 || view.status !== 1) {
            await this.removeProduct(productId);
            return;
        }

        const document = this.buildEsDocument(view);
        const skuAttributes = await this.getSkuAttributes(productId);
        document.skuAttributes = skuAttributes;

        await this.esService.indexDocument(PRODUCT_INDEX, productId, document);
    }

    async removeProduct(productId: string): Promise<void> {
        await this.esService.deleteDocument(PRODUCT_INDEX, productId);
    }

    /** Bulk reindex ALL active products. Disables refresh during reindex for performance. */
    async reindexAll(batchSize = 500): Promise<{ total: number; indexed: number; failed: number }> {
        this.logger.log(`Starting full reindex, batch size ${batchSize}`);
        let total = 0, indexed = 0, failed = 0, skip = 0;

        try {
            // Disable refresh during bulk reindex
            await this.esService['esService'].indices.putSettings({
                index: PRODUCT_INDEX, settings: { refresh_interval: '-1' },
            }).catch(() => {});

            while (true) {
                const views = await this.prisma.productDetailView.findMany({
                    where: { status: 1, deleted: 0 }, skip, take: batchSize, orderBy: { createdAt: 'asc' },
                });
                if (views.length === 0) break;
                total += views.length;

                const operations = views.flatMap((view) => [
                    { index: { _index: PRODUCT_INDEX, _id: view.id } },
                    this.buildEsDocument(view),
                ]);

                const result = await this.esService.bulk({ operations });
                indexed += result.successful;
                failed += result.failed;
                this.logger.log(`Reindex progress: ${indexed}/${total}`);
                skip += batchSize;
            }
        } finally {
            await this.esService['esService'].indices.putSettings({
                index: PRODUCT_INDEX, settings: { refresh_interval: '1s' },
            }).catch(() => {});
            await this.esService.refreshIndex(PRODUCT_INDEX);
        }

        this.logger.log(`Reindex done: ${indexed}/${total} indexed, ${failed} failed`);
        return { total, indexed, failed };
    }

    // ─── Event Listeners ──────────────────────────────────
    // Small delay (200ms) ensures ProductDetailView is rebuilt first.

    @OnEvent('product.created')
    async onProductCreated(p: { productId: string }) { await this.delayThenIndex(p.productId); }

    @OnEvent('product.updated')
    async onProductUpdated(p: { productId: string }) { await this.delayThenIndex(p.productId); }

    @OnEvent('product.deleted')
    async onProductDeleted(p: { productId: string }) { await this.removeProduct(p.productId); }

    @OnEvent('inventory.changed')
    async onInventoryChanged(p: { productId: string }) { await this.delayThenIndex(p.productId); }

    @OnEvent('review.created')
    async onReviewCreated(p: { productId: string }) { await this.delayThenIndex(p.productId); }

    @OnEvent('flash_sale.started')
    async onFlashSaleStarted(p: { productIds: string[] }) {
        for (const id of p.productIds) await this.delayThenIndex(id);
    }

    @OnEvent('flash_sale.ended')
    async onFlashSaleEnded(p: { productIds: string[] }) {
        for (const id of p.productIds) await this.delayThenIndex(id);
    }

    // ─── Private ──────────────────────────────────────────

    private async delayThenIndex(productId: string): Promise<void> {
        await new Promise((r) => setTimeout(r, 200));
        await this.indexProduct(productId);
    }

    private buildEsDocument(view: any): Record<string, unknown> {
        return {
            name: view.name,
            description: view.description ?? '',
            shopId: view.shopId,
            shopName: view.shopName,
            categoryId: view.categoryId,
            categoryPath: view.categoryPath,
            minPrice: Number(view.minPrice),
            maxPrice: Number(view.maxPrice),
            totalStock: view.totalStock,
            soldCount: view.soldCount,
            avgRating: view.avgRating,
            reviewCount: view.reviewCount,
            thumbnailUrl: view.thumbnailUrl,
            skuCount: view.skuCount,
            isFlashSale: view.isFlashSale,
            flashSalePrice: view.flashSalePrice ? Number(view.flashSalePrice) : 0,
            flashSaleStock: view.flashSaleStock ?? 0,
            status: view.status,
            skuAttributes: [],
            createdAt: view.createdAt.toISOString(),
            updatedAt: view.updatedAt.toISOString(),
            suggest: {
                input: this.generateSuggestInputs(view.name),
                contexts: { category: view.categoryId ? [view.categoryId] : [] },
            },
        };
    }

    /** "iPhone 15 Pro Max" → ["iPhone 15 Pro Max", "15 Pro Max", "Pro Max"] */
    private generateSuggestInputs(name: string): string[] {
        const words = name.split(/\s+/).filter(Boolean);
        return words.slice(0, 5).map((_, i) => words.slice(i).join(' '));
    }

    /** Fetch unique SKU attributes for nested faceted search. */
    private async getSkuAttributes(productId: string): Promise<Array<{ name: string; value: string }>> {
        const skus = await this.prisma.productSku.findMany({
            where: { productId, status: 1 }, select: { attributes: true },
        });
        const seen = new Set<string>();
        const result: Array<{ name: string; value: string }> = [];
        for (const sku of skus) {
            const attrs = sku.attributes as Record<string, string> | null;
            if (!attrs) continue;
            for (const [name, value] of Object.entries(attrs)) {
                const key = `${name}::${value}`;
                if (!seen.has(key)) { seen.add(key); result.push({ name, value }); }
            }
        }
        return result;
    }
}
```

### 11.3.3 Xử lý eventual consistency

| Tình huống | Chiến lược |
|---|---|
| Listing/search | Chấp nhận delay 200ms-2s — user không nhận ra |
| Product detail page | LUÔN query PostgreSQL trực tiếp, không dùng ES |
| Checkout, inventory check | LUÔN query PostgreSQL (real-time ACID) |
| Data drift monitoring | So sánh `COUNT(*) FROM product_detail_views` vs `GET /products/_count` |

---

## 11.4 Search API

### 11.4.1 DTOs

**File**: `backend/src/modules/search/dto/search-query.dto.ts` — NEW

```typescript
import { IsOptional, IsString, IsNumber, IsBoolean, IsEnum, Min, Max, MaxLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';

export enum SearchSortOption {
    RELEVANCE = 'relevance',
    PRICE_ASC = 'price_asc',
    PRICE_DESC = 'price_desc',
    POPULAR = 'popular',
    NEWEST = 'newest',
    RATING = 'rating',
}

export class SearchQueryDto {
    @IsOptional() @IsString() @MaxLength(200)
    q?: string;

    @IsOptional() @IsString()
    categoryId?: string;

    @IsOptional() @IsString()
    shopId?: string;

    @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
    minPrice?: number;

    @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
    maxPrice?: number;

    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5)
    minRating?: number;

    @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean()
    isFlashSale?: boolean;

    @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean()
    inStock?: boolean;

    /** Format: "Color:Red,Size:L" → nested filter */
    @IsOptional() @IsString()
    attributes?: string;

    @IsOptional() @IsEnum(SearchSortOption)
    sort?: SearchSortOption;

    @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(100)
    limit?: number = 20;

    /** Base64 encoded search_after sort values */
    @IsOptional() @IsString()
    cursor?: string;
}

export class SuggestQueryDto {
    @IsString() @MaxLength(100)
    q!: string;

    @IsOptional() @IsString()
    categoryId?: string;

    @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(20)
    limit?: number = 5;
}
```

### 11.4.2 Search Service

**File**: `backend/src/modules/search/search.service.ts` — NEW

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { CoreElasticsearchService } from 'src/core/search/elasticsearch.service';
import { SearchQueryDto, SuggestQueryDto, SearchSortOption } from './dto/search-query.dto';
import { PRODUCT_INDEX } from './search-index.mapping';

export interface SearchResult {
    items: ProductSearchHit[];
    total: number;
    cursor: string | null;
    facets: SearchFacets;
}

export interface ProductSearchHit {
    id: string;
    name: string;
    description: string;
    shopId: string;
    shopName: string;
    categoryId: string | null;
    categoryPath: string | null;
    minPrice: number;
    maxPrice: number;
    avgRating: number;
    soldCount: number;
    reviewCount: number;
    totalStock: number;
    thumbnailUrl: string | null;
    isFlashSale: boolean;
    flashSalePrice: number;
    score: number;
}

export interface SearchFacets {
    categories: Array<{ id: string; count: number }>;
    priceRanges: Array<{ from: number; to: number; count: number }>;
    ratings: Array<{ from: number; to: number; count: number }>;
    attributes: Array<{ name: string; values: Array<{ value: string; count: number }> }>;
}

export interface SuggestResult {
    suggestions: Array<{ text: string; score: number }>;
}

@Injectable()
export class SearchService {
    private readonly logger = new Logger(SearchService.name);

    constructor(private readonly esService: CoreElasticsearchService) {}

    async search(dto: SearchQueryDto): Promise<SearchResult> {
        const { query, sort, searchAfter } = this.buildSearchQuery(dto);

        const response = await this.esService.search<Record<string, any>>({
            index: PRODUCT_INDEX,
            query, sort,
            search_after: searchAfter,
            size: dto.limit ?? 20,
            track_total_hits: true,
            aggs: this.buildAggregations(),
            _source: ['name','description','shopId','shopName','categoryId','categoryPath',
                'minPrice','maxPrice','avgRating','soldCount','reviewCount','totalStock',
                'thumbnailUrl','isFlashSale','flashSalePrice'],
        });

        return this.formatResponse(response, dto.limit ?? 20);
    }

    async suggest(dto: SuggestQueryDto): Promise<SuggestResult> {
        const contexts: Record<string, string[]> = {};
        if (dto.categoryId) contexts.category = [dto.categoryId];

        const response = await this.esService.search({
            index: PRODUCT_INDEX,
            suggest: {
                product_suggest: {
                    prefix: dto.q,
                    completion: {
                        field: 'suggest', size: dto.limit ?? 5,
                        skip_duplicates: true, fuzzy: { fuzziness: 'AUTO' },
                        ...(Object.keys(contexts).length > 0 && { contexts }),
                    },
                },
            },
            size: 0,
        });

        const options = (response.suggest as any)?.product_suggest?.[0]?.options ?? [];
        return { suggestions: options.map((o: any) => ({ text: o.text, score: o._score })) };
    }

    async getPopularSearches(limit = 10): Promise<Array<{ term: string; count: number }>> {
        // TODO: Implement search logging + terms aggregation on search_logs index
        return [{ term: 'iphone', count: 0 }, { term: 'samsung', count: 0 }];
    }

    // ─── Query Building ───────────────────────────────────
    // WHY must vs filter: must → ảnh hưởng relevance score, filter → binary yes/no, cached bởi ES

    private buildSearchQuery(dto: SearchQueryDto) {
        const must: any[] = [];
        const filter: any[] = [{ term: { status: 1 } }]; // Always filter active products

        if (dto.q?.trim()) {
            must.push({
                multi_match: {
                    query: dto.q.trim(),
                    fields: ['name^3', 'name.autocomplete^1.5', 'description', 'shopName'],
                    type: 'best_fields',
                    fuzziness: 'AUTO',
                    prefix_length: 2,
                },
            });
        }

        if (dto.categoryId) filter.push({ term: { categoryId: dto.categoryId } });
        if (dto.shopId) filter.push({ term: { shopId: dto.shopId } });

        if (dto.minPrice !== undefined || dto.maxPrice !== undefined) {
            const range: any = {};
            if (dto.minPrice !== undefined) range.gte = dto.minPrice;
            if (dto.maxPrice !== undefined) range.lte = dto.maxPrice;
            filter.push({ range: { minPrice: range } });
        }

        if (dto.minRating !== undefined) filter.push({ range: { avgRating: { gte: dto.minRating } } });
        if (dto.isFlashSale !== undefined) filter.push({ term: { isFlashSale: dto.isFlashSale } });
        if (dto.inStock === true) filter.push({ range: { totalStock: { gt: 0 } } });

        // Nested attribute filters: "Color:Red,Size:L"
        if (dto.attributes) {
            for (const attr of this.parseAttributes(dto.attributes)) {
                filter.push({
                    nested: {
                        path: 'skuAttributes',
                        query: { bool: { must: [
                            { term: { 'skuAttributes.name': attr.name } },
                            { term: { 'skuAttributes.value': attr.value } },
                        ]}},
                    },
                });
            }
        }

        const query = { bool: { ...(must.length > 0 && { must }), filter } };
        const sort = this.buildSort(dto.sort, !!dto.q);

        let searchAfter: any[] | undefined;
        if (dto.cursor) {
            try { searchAfter = JSON.parse(Buffer.from(dto.cursor, 'base64').toString('utf8')); }
            catch { searchAfter = undefined; }
        }

        return { query, sort, searchAfter };
    }

    /** IMPORTANT: Luôn có _id làm tiebreaker — tránh skip/duplicate khi paginate. */
    private buildSort(sortOption?: SearchSortOption, hasQuery?: boolean): Array<Record<string, any>> {
        const effective = sortOption ?? (hasQuery ? SearchSortOption.RELEVANCE : SearchSortOption.POPULAR);
        const sort: Array<Record<string, any>> = [];

        switch (effective) {
            case SearchSortOption.RELEVANCE:  sort.push({ _score: { order: 'desc' } }); break;
            case SearchSortOption.PRICE_ASC:  sort.push({ minPrice: { order: 'asc' } }); break;
            case SearchSortOption.PRICE_DESC: sort.push({ minPrice: { order: 'desc' } }); break;
            case SearchSortOption.POPULAR:    sort.push({ soldCount: { order: 'desc' } }); break;
            case SearchSortOption.NEWEST:     sort.push({ createdAt: { order: 'desc' } }); break;
            case SearchSortOption.RATING:     sort.push({ avgRating: { order: 'desc' } }); break;
        }
        sort.push({ _id: { order: 'asc' } }); // Tiebreaker
        return sort;
    }

    private parseAttributes(s: string): Array<{ name: string; value: string }> {
        return s.split(',').map((p) => { const [n, v] = p.split(':'); return n && v ? { name: n.trim(), value: v.trim() } : null; })
            .filter((a): a is { name: string; value: string } => a !== null);
    }

    // ─── Response Formatting ──────────────────────────────

    private formatResponse(response: any, pageSize: number): SearchResult {
        const hits = response.hits?.hits ?? [];
        const total = typeof response.hits?.total === 'object' ? response.hits.total.value : response.hits?.total ?? 0;

        const items: ProductSearchHit[] = hits.map((h: any) => ({
            id: h._id, score: h._score ?? 0, ...h._source,
        }));

        let cursor: string | null = null;
        if (hits.length === pageSize && hits.length > 0) {
            const lastSort = hits[hits.length - 1].sort;
            if (lastSort) cursor = Buffer.from(JSON.stringify(lastSort)).toString('base64');
        }

        return { items, total, cursor, facets: this.extractFacets(response.aggregations) };
    }

    private extractFacets(aggs: any): SearchFacets {
        const f: SearchFacets = { categories: [], priceRanges: [], ratings: [], attributes: [] };
        if (!aggs) return f;

        f.categories = aggs.categories?.buckets?.map((b: any) => ({ id: b.key, count: b.doc_count })) ?? [];
        f.priceRanges = aggs.price_ranges?.buckets?.filter((b: any) => b.doc_count > 0)
            .map((b: any) => ({ from: b.from ?? 0, to: b.to ?? Infinity, count: b.doc_count })) ?? [];
        f.ratings = aggs.ratings?.buckets?.filter((b: any) => b.doc_count > 0)
            .map((b: any) => ({ from: b.from ?? 0, to: b.to ?? 5, count: b.doc_count })) ?? [];

        const attrBuckets = aggs.attributes?.attr_names?.buckets ?? [];
        f.attributes = attrBuckets.map((nb: any) => ({
            name: nb.key,
            values: nb.attr_values?.buckets?.map((vb: any) => ({ value: vb.key, count: vb.doc_count })) ?? [],
        }));
        return f;
    }

    // ─── Aggregation config — xem chi tiết section 11.5 ──

    private buildAggregations(): Record<string, any> {
        return {
            categories: { terms: { field: 'categoryId', size: 50 } },
            price_ranges: {
                range: { field: 'minPrice', ranges: [
                    { to: 100000 }, { from: 100000, to: 500000 }, { from: 500000, to: 1000000 },
                    { from: 1000000, to: 5000000 }, { from: 5000000, to: 10000000 },
                    { from: 10000000, to: 50000000 }, { from: 50000000 },
                ]},
            },
            ratings: {
                range: { field: 'avgRating', ranges: [
                    { from: 4, to: 5.01 }, { from: 3, to: 4 }, { from: 2, to: 3 }, { from: 1, to: 2 },
                ]},
            },
            attributes: {
                nested: { path: 'skuAttributes' },
                aggs: { attr_names: {
                    terms: { field: 'skuAttributes.name', size: 20 },
                    aggs: { attr_values: { terms: { field: 'skuAttributes.value', size: 50 } } },
                }},
            },
        };
    }
}
```

### 11.4.3 Search Controller

**File**: `backend/src/modules/search/search.controller.ts` — NEW

```typescript
import { Controller, Get, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { SearchService, SearchResult, SuggestResult } from './search.service';
import { SearchQueryDto, SuggestQueryDto } from './dto/search-query.dto';
import { Public } from 'src/common/decorators/public.decorator';

@Controller('api/v1/search')
export class SearchController {
    constructor(private readonly searchService: SearchService) {}

    /** GET /api/v1/search?q=iphone&categoryId=cat-123&sort=popular&cursor=... */
    @Get() @Public() @HttpCode(HttpStatus.OK)
    async search(@Query() query: SearchQueryDto): Promise<SearchResult> {
        return this.searchService.search(query);
    }

    /** GET /api/v1/search/suggest?q=iph → autocomplete suggestions */
    @Get('suggest') @Public() @HttpCode(HttpStatus.OK)
    async suggest(@Query() query: SuggestQueryDto): Promise<SuggestResult> {
        return this.searchService.suggest(query);
    }

    /** GET /api/v1/search/popular → popular search terms */
    @Get('popular') @Public() @HttpCode(HttpStatus.OK)
    async popular(): Promise<Array<{ term: string; count: number }>> {
        return this.searchService.getPopularSearches();
    }
}
```

### 11.4.4 Search Module

**File**: `backend/src/modules/search/search.module.ts` — NEW

```typescript
import { Module } from '@nestjs/common';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { SearchSyncService } from './search-sync.service';

@Module({
    controllers: [SearchController],
    providers: [SearchService, SearchSyncService],
    exports: [SearchService, SearchSyncService],
})
export class SearchModule {}
```

### 11.4.5 Tại sao search_after thay vì from/size?

| Cách | Complexity | Giới hạn |
|---|---|---|
| **from/size** | O(from + size) — chậm ở deep pages | Mặc định `from + size ≤ 10,000` |
| **scroll** | O(size) | Giữ context trên server — tốn memory |
| **search_after** | O(size) bất kể trang nào | Không nhảy đến page X |

**Chọn search_after**: Performance O(size), stateless, phù hợp infinite scroll / "Load more" pattern. Cursor encode Base64 để frontend không cần hiểu cấu trúc internal.

---

## 11.5 Faceted Search (Aggregations)

### 11.5.1 Faceted Search là gì?

Tìm kiếm theo facet cho phép user **lọc kết quả theo nhiều chiều** đồng thời, mỗi chiều hiển thị **document count**:

```
Search "điện thoại" → 15,432 kết quả

├─── Danh mục ──────────────────
│ Điện thoại & Phụ kiện (8,234)
│ Thiết bị điện tử (3,456)
├─── Khoảng giá ────────────────
│ Dưới 1 triệu (3,200)
│ 1 - 5 triệu (5,400)
│ 5 - 10 triệu (4,300)
├─── Đánh giá ──────────────────
│ 4 sao trở lên (9,800)
│ 3 sao trở lên (12,100)
├─── Màu sắc ──────────────────
│ Đen (4,500)  │ Trắng (3,200)
├─── Bộ nhớ ────────────────────
│ 128GB (5,200) │ 256GB (4,800)
```

Trong PostgreSQL, mỗi facet cần **1 COUNT query riêng biệt** (5-7 queries). ES tính **tất cả trong 1 request** bằng aggregations — tận dụng inverted index.

### 11.5.2 Chi tiết từng loại Aggregation

**1. Category Facets (Terms Aggregation)**: Group by `categoryId`, count documents mỗi group. `size: 50` = top 50 categories. Frontend cần join với category name (cache phía client).

**2. Price Range Facets (Range Aggregation)**: Dùng `range` thay vì `histogram` (interval cố định) vì giá sản phẩm phân bố **skewed** — 70% dưới 5 triệu, 5% trên 50 triệu. Range cho phép khoảng giá tùy chỉnh phù hợp thị trường VN.

**3. Rating Facets (Range Aggregation)**: `to` exclusive trong ES → dùng `5.01` thay vì `5` để bao gồm rating = 5.0.

**4. Attribute Facets (Nested Terms Aggregation)**: Phức tạp nhất — đi vào nested documents trước (`nested.path: skuAttributes`), rồi aggregate 2 cấp: attribute name → attribute value. Kết quả: `[{ name: "Color", values: [{ value: "Black", count: 4500 }, ...] }, ...]`

### 11.5.3 Post-filter Pattern (nâng cao)

**Vấn đề**: Khi user chọn filter "Danh mục = Điện thoại", category facet chỉ hiển thị "Điện thoại" — các danh mục khác biến mất.

**Giải pháp Shopee/Amazon**: Mỗi facet dimension dùng `global` aggregation + exclude **chỉ filter của chính nó**, giữ filters từ dimensions khác. Category facet hiển thị counts **trước khi** filter category, nhưng **sau khi** filter price/rating.

**Cho Phase 11**: Dùng query filter đơn giản. Nâng cấp lên post-filter khi cần UX giống Shopee.

---

## Danh sách file & Thứ tự triển khai

| STT | File | Hành động |
|---|---|---|
| 1 | `docker-compose.yml` | SỬA — thêm elasticsearch + kibana |
| 2 | `docker/elasticsearch/Dockerfile` | MỚI — custom image với ICU |
| 3 | `backend/src/core/search/elasticsearch.module.ts` | MỚI |
| 4 | `backend/src/core/search/elasticsearch.service.ts` | MỚI |
| 5 | `backend/src/modules/search/search-index.mapping.ts` | MỚI |
| 6 | `backend/src/modules/search/search-sync.service.ts` | MỚI |
| 7 | `backend/src/modules/search/dto/search-query.dto.ts` | MỚI |
| 8 | `backend/src/modules/search/search.service.ts` | MỚI |
| 9 | `backend/src/modules/search/search.controller.ts` | MỚI |
| 10 | `backend/src/modules/search/search.module.ts` | MỚI |
| 11 | `backend/src/app.module.ts` | SỬA — import modules |
| 12 | `.env` | SỬA — thêm ELASTICSEARCH_NODE |

### Thứ tự

```
Bước 1: docker-compose + Dockerfile → docker compose up -d elasticsearch kibana
         Verify: curl http://localhost:9200 , http://localhost:5601

Bước 2: elasticsearch.module.ts + elasticsearch.service.ts + đăng ký app.module
         Verify: App log "Elasticsearch connected"

Bước 3: search-index.mapping.ts → Verify: Kibana GET /products/_mapping

Bước 4: search-sync.service.ts → tạo sản phẩm → Kibana GET /products/_search

Bước 5: DTOs + search.service.ts + search.controller.ts + search.module.ts
         Verify: GET /api/v1/search?q=test , GET /api/v1/search/suggest?q=iph

Bước 6: reindexAll() → verify total documents = total ProductDetailView active
```

---

## Pitfalls & Gotchas

### 1. WRONG: Query PostgreSQL cho search thay vì ES

```typescript
// SAI — ILIKE '%query%' → full table scan, không ranking, không facets
const products = await this.prisma.productDetailView.findMany({
    where: { name: { contains: query, mode: 'insensitive' } },
});
```

### 2. WRONG: Sync ES trong request cycle

```typescript
// SAI — ES down = API down, block response
async createProduct(dto) {
    const product = await this.prisma.product.create({ data: dto });
    await this.esService.index(PRODUCT_INDEX, product.id, product); // BLOCKING!
    return product;
}
```

**Đúng**: Event-driven async sync — write DB → emit event → listener index ES.

### 3. WRONG: Không có Vietnamese analyzer

Standard analyzer tách "điện thoại" → ["điện", "thoại"]. Search "dien thoai" (không dấu) **không match** vì thiếu ICU folding.

### 4. WRONG: Reindex toàn bộ mỗi lần thay đổi

Chỉ cần index/update **single document** bị thay đổi. `reindexAll()` chỉ dùng cho migration/recovery.

### 5. WRONG: from/size cho deep pagination

ES giới hạn `from + size ≤ 10,000`. Performance O(from + size). **Đúng**: `search_after` — O(size) bất kể page.

### 6. WRONG: Dynamic mapping trong production

ES tự detect field type khi `dynamic: true` → mapping explosion. **Đúng**: `dynamic: 'strict'`.

### 7. WRONG: Sort không có tiebreaker

500 sản phẩm cùng `soldCount = 0` → thứ tự không deterministic → documents bị skip/duplicate giữa các page. **Đúng**: Luôn thêm `_id` làm tiebreaker.

---

## Interview HOT Questions

### Q1: Tại sao cần Elasticsearch khi đã có PostgreSQL full-text search?

PostgreSQL FTS đủ cho use case đơn giản (blog, documentation). E-commerce cần:
1. **Relevance tuning**: BM25 + multi_match + boosting — "sản phẩm bán chạy rank cao hơn"
2. **Faceted search**: 5-7 filter dimensions trong 1 request (PostgreSQL cần 5-7 COUNT queries riêng)
3. **Vietnamese**: ICU folding "điện" → "dien" tự động
4. **Autocomplete**: Completion Suggester (FST, sub-ms) vs LIKE '%prefix%' (scan)
5. **Separation of concerns**: Search workload (CPU-intensive) tách khỏi transactional workload (ACID)

### Q2: Data sync giữa DB và ES xử lý eventual consistency thế nào?

Chấp nhận **eventual consistency** (delay 200ms-2s) cho search vì listing không cần real-time. **Critical paths** (checkout, inventory check) luôn query PostgreSQL trực tiếp. Luồng: Domain event → ProductDetailView rebuild → SearchSyncService index ES. Recovery: `reindexAll()` cho migration/drift. Monitoring: so sánh DB count vs ES count.

### Q3: Faceted search hoạt động ra sao?

Dùng ES **aggregations** — tính thống kê trên toàn bộ matching documents (không chỉ page). 4 loại: Terms (category), Range (price, rating), Nested (dynamic attributes). Tất cả chạy **1 ES request** cùng search query. Nâng cao: **post-filter pattern** — mỗi facet dimension exclude chỉ filter của chính nó, giống UX Shopee/Amazon.

### Q4: Nested type khác gì object type? Khi nào dùng?

Object type flatten `[{Color:Red}, {Size:L}]` → `name:[Color,Size], value:[Red,L]` → query `Color=L` match sai. Nested type giữ ranh giới — mỗi object là hidden Lucene document riêng → query chính xác. Dùng khi cần filter/aggregate trên **tổ hợp fields** trong cùng object con. Trade-off: chậm hơn flat ~2-3x.

### Q5: search_after khác gì from/size?

from/size: O(from + size), giới hạn 10K. search_after: O(size) bất kể depth, stateless, phù hợp infinite scroll. Trade-off: không nhảy đến page X — chỉ "next page". Phù hợp e-commerce vì user hiếm khi nhảy đến page 50.
