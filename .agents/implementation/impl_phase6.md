# Phase 6: Search & Database Optimization

> **Stack liên quan:** Elasticsearch 8 + PostgreSQL 16 + Prisma + Redis  
> **Patterns:** Full-text Search, Index Strategy, N+1 Prevention, Query Optimization, Search-as-you-type  
> **Thời gian estimate:** 3–4 ngày

---

## Tại sao Phase này quan trọng?

Phase 6 là ranh giới giữa "app chạy được" và "app chạy được ở scale". Ba vấn đề xuất hiện khi data lớn dần:

### 1. PostgreSQL LIKE search không dùng được ở scale

`WHERE name LIKE '%điện thoại%'` với 1 triệu sản phẩm:
- Full table scan — không dùng index
- Không hiểu tiếng Việt: "dien thoai" ≠ "điện thoại" (không diacritic-aware)
- Không ranking relevance: "Điện thoại Samsung" và "Điện thoại Nokia 3310 cũ" có cùng score
- Không typo tolerance: "điện thoai" (thiếu ộ) → 0 kết quả

Elasticsearch giải quyết tất cả: inverted index O(1), Vietnamese analyzer, BM25 scoring, fuzzy matching.

### 2. Missing indexes = silent performance killer

Query chạy đúng ở dev (1,000 rows) nhưng timeout ở production (1,000,000 rows). Không có error — chỉ chậm. PostgreSQL `EXPLAIN ANALYZE` là công cụ bắt buộc phải biết.

Các index phổ biến bị miss:
- Foreign key columns không có index → JOIN slow
- Columns trong WHERE clause thường query
- Composite index không đúng thứ tự columns
- Partial index (index chỉ một subset rows)

### 3. N+1 là bug ẩn phổ biến nhất trong ORM

```
Fetch 20 products → 1 query
Load seller của mỗi product → 20 queries
Load images → 20 queries
Load category → 20 queries
Total: 61 queries thay vì 1
```

ORM tự động làm lazy loading → developer không nhìn thấy → chỉ phát hiện khi production chậm. Cần tool để detect và pattern để prevent.

---

## 1. Elasticsearch Integration

### WHY — Giải thích từ gốc rễ

**Tại sao không dùng PostgreSQL Full-Text Search?**

PostgreSQL có built-in FTS (`tsvector`, `tsquery`) nhưng:

| Feature | PostgreSQL FTS | Elasticsearch |
|---|---|---|
| Vietnamese analyzer | Không native | Có (ICU, custom) |
| Fuzzy matching | Hạn chế | Tốt (Levenshtein) |
| Search-as-you-type | Không | Có (edge_ngram) |
| Relevance tuning | Cơ bản | BM25 + boosting |
| Aggregations/Facets | Không | Có (category counts) |
| Horizontal scale | Không dễ | Native sharding |
| Sync complexity | Không cần | Cần implement |

**Trade-off:** Elasticsearch thêm complexity (sync, operational overhead). Nên dùng khi:
- Search là core feature (sàn TMĐT, job board, news)
- Cần faceted search (filter + count cùng lúc)
- > 100k documents với full-text search
- Cần multilingual support

**BM25 Scoring hoạt động như thế nào?**

BM25 (Best Match 25) là algorithm ranking mặc định của Elasticsearch:

```
Score(D, Q) = Σ IDF(qi) × (f(qi,D) × (k1+1)) / (f(qi,D) + k1 × (1 - b + b × |D|/avgdl))
```

Dịch nôm:
- **IDF**: "điện thoại" xuất hiện trong 90% documents → ít valuable hơn "OLED 120Hz" chỉ xuất hiện 1%
- **TF**: Từ xuất hiện nhiều lần trong document → score cao hơn
- **Field length normalization**: Document ngắn có cùng TF score → score cao hơn document dài

Ý nghĩa thực tế: Search "Samsung Galaxy" → sản phẩm có tên ngắn "Samsung Galaxy S24" rank cao hơn mô tả dài 2000 chữ có chứa "Samsung Galaxy" hai lần.

### HOW — Implement từng bước

#### Bước 1: Docker setup Elasticsearch

```yaml
# docker-compose.yml (thêm vào)
services:
  elasticsearch:
    image: docker.elastic.co/elasticsearch/elasticsearch:8.11.0
    container_name: es01
    environment:
      - node.name=es01
      - cluster.name=flash-sale-cluster
      - discovery.type=single-node
      - ELASTIC_PASSWORD=${ELASTIC_PASSWORD}
      - xpack.security.enabled=true
      - xpack.security.http.ssl.enabled=false  # Dev only — prod cần SSL
      - ES_JAVA_OPTS=-Xms512m -Xmx512m  # Dev: 512MB, Prod: >= 4GB
    ports:
      - "9200:9200"
    volumes:
      - es_data:/usr/share/elasticsearch/data
    healthcheck:
      test: ["CMD-SHELL", "curl -s -u elastic:${ELASTIC_PASSWORD} http://localhost:9200/_cluster/health | grep -q '\"status\":\"green\"\\|\"status\":\"yellow\"'"]
      interval: 30s
      timeout: 10s
      retries: 5
    networks:
      - app-network

volumes:
  es_data:
```

#### Bước 2: ElasticsearchModule setup

```typescript
// src/modules/search/elasticsearch.module.ts

import { Module, Global } from '@nestjs/common';
import { ElasticsearchModule as NestElasticsearchModule } from '@nestjs/elasticsearch';
import { ConfigModule, ConfigService } from '@nestjs/config';

@Global()
@Module({
  imports: [
    NestElasticsearchModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        node: config.get<string>('elasticsearch.node'),
        auth: {
          username: config.get<string>('elasticsearch.username'),
          password: config.get<string>('elasticsearch.password'),
        },
        // Retry logic — ES có thể restart
        maxRetries: 3,
        requestTimeout: 5000,
        sniffOnStart: false, // Single node dev, bật khi cluster
      }),
    }),
  ],
  exports: [NestElasticsearchModule],
})
export class ElasticsearchModule {}
```

#### Bước 3: Index mapping — quan trọng nhất

Mapping là schema của Elasticsearch. Sai mapping = không search được. Phải define trước khi index document.

```typescript
// src/modules/search/product-search.index.ts

export const PRODUCT_INDEX = 'products';

/**
 * Mapping chi tiết — mỗi field có purpose rõ ràng
 */
export const PRODUCT_INDEX_MAPPING = {
  settings: {
    number_of_shards: 1,      // Dev: 1 shard. Prod: tính toán theo data size
    number_of_replicas: 0,    // Dev: 0. Prod: >= 1 cho HA
    analysis: {
      analyzer: {
        /**
         * Vietnamese analyzer: lowercase + tách từ tiếng Việt
         * Dùng cho field name, description
         */
        vietnamese_analyzer: {
          type: 'custom',
          tokenizer: 'icu_tokenizer',    // ICU plugin — handle tiếng Việt tốt hơn standard
          filter: [
            'icu_folding',               // "điện thoại" → "dien thoai" (normalize diacritics)
            'lowercase',
            'vietnamese_stop',
          ],
        },
        /**
         * Autocomplete analyzer: edge_ngram
         * "Sam" → match "Samsung"
         * Dùng cho search-as-you-type
         */
        autocomplete_analyzer: {
          type: 'custom',
          tokenizer: 'autocomplete_tokenizer',
          filter: ['lowercase'],
        },
        /**
         * Search analyzer cho autocomplete: KHÔNG dùng ngram khi search
         * Query "Sam" → tìm edge ngram, không generate ngram từ query
         */
        autocomplete_search_analyzer: {
          type: 'custom',
          tokenizer: 'standard',
          filter: ['lowercase'],
        },
      },
      tokenizer: {
        autocomplete_tokenizer: {
          type: 'edge_ngram',
          min_gram: 2,    // "Sa" là minimum
          max_gram: 20,   // "Samsung Galaxy S24 Ultra" maximum
          token_chars: ['letter', 'digit'],
        },
      },
      filter: {
        vietnamese_stop: {
          type: 'stop',
          stopwords: ['và', 'hoặc', 'của', 'là', 'với', 'cho', 'trong', 'có'],
        },
      },
    },
  },
  mappings: {
    properties: {
      id: { type: 'keyword' },       // Exact match — không analyze
      name: {
        type: 'text',
        analyzer: 'vietnamese_analyzer',
        // Multi-field: name.autocomplete dùng edge_ngram
        fields: {
          autocomplete: {
            type: 'text',
            analyzer: 'autocomplete_analyzer',
            search_analyzer: 'autocomplete_search_analyzer',
          },
          // name.keyword cho sorting và aggregation
          keyword: { type: 'keyword', ignore_above: 256 },
        },
      },
      description: {
        type: 'text',
        analyzer: 'vietnamese_analyzer',
        // Description ít quan trọng hơn name khi search
        // boost sẽ được set lúc query
      },
      // Giá để filter range
      priceInCents: { type: 'integer' },
      priceCurrency: { type: 'keyword' },
      stock: { type: 'integer' },
      status: { type: 'keyword' },
      categoryId: { type: 'keyword' },
      categoryName: {
        type: 'text',
        analyzer: 'vietnamese_analyzer',
        fields: {
          keyword: { type: 'keyword' },
        },
      },
      sellerId: { type: 'keyword' },
      sellerName: {
        type: 'text',
        analyzer: 'vietnamese_analyzer',
        fields: {
          keyword: { type: 'keyword' },
        },
      },
      // Tags cho faceted search
      tags: { type: 'keyword' },
      // Thumbnail key (không search, chỉ retrieve)
      thumbnailKey: { type: 'keyword', index: false },
      createdAt: { type: 'date' },
      updatedAt: { type: 'date' },
    },
  },
};
```

#### Bước 4: ProductSearchService

```typescript
// src/modules/search/product-search.service.ts

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ElasticsearchService } from '@nestjs/elasticsearch';
import { PRODUCT_INDEX, PRODUCT_INDEX_MAPPING } from './product-search.index';
import { SearchProductsDto } from './dto/search-products.dto';
import { ProductSearchDocument } from './interfaces/product-search-document.interface';

@Injectable()
export class ProductSearchService implements OnModuleInit {
  private readonly logger = new Logger(ProductSearchService.name);

  constructor(private readonly es: ElasticsearchService) {}

  async onModuleInit(): Promise<void> {
    await this.ensureIndexExists();
  }

  /**
   * Tạo/cập nhật mapping khi start.
   * Idempotent — safe to call multiple times.
   */
  private async ensureIndexExists(): Promise<void> {
    const exists = await this.es.indices.exists({ index: PRODUCT_INDEX });

    if (!exists) {
      await this.es.indices.create({
        index: PRODUCT_INDEX,
        body: PRODUCT_INDEX_MAPPING,
      });
      this.logger.log(`Created Elasticsearch index: ${PRODUCT_INDEX}`);
    } else {
      // Update mapping nếu có thêm field mới
      // (ES không cho thay đổi type của field đã tồn tại)
      try {
        await this.es.indices.putMapping({
          index: PRODUCT_INDEX,
          body: PRODUCT_INDEX_MAPPING.mappings,
        });
      } catch (err) {
        this.logger.warn(`Mapping update skipped: ${err.message}`);
      }
    }
  }

  /**
   * Index một product vào Elasticsearch.
   * Gọi sau khi product được tạo/cập nhật trong PostgreSQL.
   */
  async indexProduct(product: ProductSearchDocument): Promise<void> {
    await this.es.index({
      index: PRODUCT_INDEX,
      id: product.id,  // Dùng product ID làm ES document ID
      document: {
        ...product,
        // Chỉ index PUBLISHED products
        // Nếu status khác → không xuất hiện trong search
      },
    });
  }

  /**
   * Update một field của product document.
   * Dùng khi chỉ thay đổi price/stock — không cần re-index toàn bộ.
   */
  async updateProductPartial(
    productId: string,
    updates: Partial<ProductSearchDocument>,
  ): Promise<void> {
    await this.es.update({
      index: PRODUCT_INDEX,
      id: productId,
      doc: updates,
      // Không throw nếu document không tồn tại
      doc_as_upsert: true,
    });
  }

  /**
   * Xóa product khỏi search index.
   * Gọi khi product bị delete hoặc unpublish.
   */
  async removeProduct(productId: string): Promise<void> {
    try {
      await this.es.delete({
        index: PRODUCT_INDEX,
        id: productId,
      });
    } catch (err) {
      // Document không tồn tại — ignore
      if (err.meta?.statusCode !== 404) {
        throw err;
      }
    }
  }

  /**
   * Full-text search với filters và pagination.
   * Đây là query phức tạp nhất — giải thích từng phần.
   */
  async searchProducts(dto: SearchProductsDto): Promise<{
    hits: ProductSearchDocument[];
    total: number;
    aggregations: ProductAggregations;
    nextCursor: string | null;
  }> {
    const { query, categoryId, minPrice, maxPrice, sellerId, cursor, limit = 20 } = dto;

    // ─── Build query ─────────────────────────────────────────────
    const mustClauses: any[] = [
      // Chỉ search PUBLISHED products
      { term: { status: 'PUBLISHED' } },
    ];

    const filterClauses: any[] = [];

    if (categoryId) {
      filterClauses.push({ term: { categoryId } });
    }

    if (sellerId) {
      filterClauses.push({ term: { sellerId } });
    }

    if (minPrice !== undefined || maxPrice !== undefined) {
      filterClauses.push({
        range: {
          priceInCents: {
            ...(minPrice !== undefined && { gte: minPrice }),
            ...(maxPrice !== undefined && { lte: maxPrice }),
          },
        },
      });
    }

    // ─── Full-text query ──────────────────────────────────────────
    let fullTextQuery: any = null;

    if (query && query.trim()) {
      fullTextQuery = {
        /**
         * multi_match: search trên nhiều fields cùng lúc với boost khác nhau
         * name^3 → name quan trọng gấp 3 lần description
         * name.autocomplete^2 → autocomplete boost nhẹ hơn exact match
         */
        multi_match: {
          query: query.trim(),
          fields: [
            'name^3',                    // Tên sản phẩm: quan trọng nhất
            'name.autocomplete^2',        // Autocomplete: quan trọng thứ hai
            'categoryName^1.5',           // Category: bonus nếu match
            'sellerName^1',               // Seller: ít quan trọng nhất
            'description',               // Description: baseline, no boost
          ],
          type: 'best_fields',           // Score = max field score (không cộng tất cả)
          fuzziness: 'AUTO',             // Typo tolerance: "điện thoai" → "điện thoại"
          prefix_length: 2,             // Tối thiểu 2 ký tự exact trước khi fuzzy
          operator: 'or',               // "samsung galaxy" → match "samsung" OR "galaxy"
        },
      };
    }

    // ─── Cursor-based pagination cho ES ──────────────────────────
    // ES không dùng ID cursor như Postgres.
    // Dùng search_after với [sort_value, id] làm cursor.
    let searchAfter: any[] | undefined;
    if (cursor) {
      try {
        const decoded = JSON.parse(
          Buffer.from(cursor, 'base64url').toString('utf-8'),
        );
        searchAfter = decoded.searchAfter;
      } catch {
        throw new BadRequestException('Invalid search cursor');
      }
    }

    // ─── Execute query ────────────────────────────────────────────
    const response = await this.es.search({
      index: PRODUCT_INDEX,
      body: {
        query: {
          bool: {
            must: fullTextQuery ? [...mustClauses, fullTextQuery] : mustClauses,
            filter: filterClauses,
          },
        },
        // Aggregations — trả về category counts, price ranges
        // Giúp frontend hiển thị faceted filters
        aggs: {
          by_category: {
            terms: {
              field: 'categoryId',
              size: 20,  // Top 20 categories
            },
            aggs: {
              category_name: {
                terms: { field: 'categoryName.keyword', size: 1 },
              },
            },
          },
          price_stats: {
            stats: { field: 'priceInCents' },
          },
          price_ranges: {
            range: {
              field: 'priceInCents',
              ranges: [
                { key: 'under_100k', to: 100_000 },
                { key: '100k_500k', from: 100_000, to: 500_000 },
                { key: '500k_1m', from: 500_000, to: 1_000_000 },
                { key: 'over_1m', from: 1_000_000 },
              ],
            },
          },
        },
        sort: [
          // Sort theo relevance score (nếu có query), sau đó theo createdAt
          ...(fullTextQuery ? [{ _score: { order: 'desc' } }] : []),
          { createdAt: { order: 'desc' } },
          { id: { order: 'desc' } },  // Tiebreaker — đảm bảo deterministic
        ],
        size: limit + 1,  // +1 để detect hasNextPage
        ...(searchAfter && { search_after: searchAfter }),
        // Không dùng from/size pagination (memory intensive)
        // search_after là cursor-based pagination của ES
      },
    });

    const hits = response.hits.hits;
    const hasNextPage = hits.length > limit;
    const items = hasNextPage ? hits.slice(0, -1) : hits;

    // Build next cursor từ sort values của item cuối
    let nextCursor: string | null = null;
    if (hasNextPage && items.length > 0) {
      const lastItem = items[items.length - 1];
      const payload = { searchAfter: lastItem.sort };
      nextCursor = Buffer.from(JSON.stringify(payload)).toString('base64url');
    }

    // Parse aggregations
    const aggs = response.aggregations as any;
    const aggregations: ProductAggregations = {
      categories: (aggs?.by_category?.buckets ?? []).map((b: any) => ({
        categoryId: b.key,
        categoryName: b.category_name?.buckets?.[0]?.key ?? b.key,
        count: b.doc_count,
      })),
      priceStats: {
        min: aggs?.price_stats?.min ?? 0,
        max: aggs?.price_stats?.max ?? 0,
        avg: aggs?.price_stats?.avg ?? 0,
      },
      priceRanges: (aggs?.price_ranges?.buckets ?? []).map((b: any) => ({
        key: b.key,
        count: b.doc_count,
      })),
    };

    return {
      hits: items.map((h) => h._source as ProductSearchDocument),
      total: typeof response.hits.total === 'number'
        ? response.hits.total
        : response.hits.total?.value ?? 0,
      aggregations,
      nextCursor,
    };
  }

  /**
   * Bulk reindex — đồng bộ toàn bộ products từ PostgreSQL vào ES.
   * Dùng khi: lần đầu setup, mapping thay đổi, data out of sync.
   */
  async bulkReindex(products: ProductSearchDocument[]): Promise<{
    indexed: number;
    errors: number;
  }> {
    if (products.length === 0) return { indexed: 0, errors: 0 };

    // Bulk API: gửi nhiều documents trong 1 request
    // Format: [{ index: { _id } }, { document }, { index: { _id } }, { document }, ...]
    const operations = products.flatMap((p) => [
      { index: { _index: PRODUCT_INDEX, _id: p.id } },
      p,
    ]);

    const response = await this.es.bulk({
      refresh: true,  // Wait for indexing — chỉ dùng cho reindex, không dùng realtime
      operations,
    });

    const errors = response.items.filter((i) => i.index?.error).length;
    const indexed = response.items.length - errors;

    if (errors > 0) {
      this.logger.error(`Bulk reindex: ${errors} errors out of ${products.length}`);
    }

    return { indexed, errors };
  }
}
```

#### Bước 5: Sync PostgreSQL → Elasticsearch

Đây là phần phức tạp nhất. Khi product thay đổi trong PostgreSQL, cần sync vào ES. Có 3 chiến lược:

**Chiến lược A: Synchronous (dùng cho Phase này)** — đơn giản, không cần MQ

```typescript
// src/modules/product/commands/create-product/create-product.handler.ts
// (Thêm vào handler đã có từ Phase 5)

@CommandHandler(CreateProductCommand)
export class CreateProductHandler implements ICommandHandler<CreateProductCommand> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly productSearchService: ProductSearchService,
    private readonly auditService: AuditService,
  ) {}

  async execute(command: CreateProductCommand): Promise<{ id: string }> {
    // ... existing code ...

    const product = await this.prisma.$transaction(async (tx) => {
      return tx.product.create({ data: { ... } });
    });

    // Sync vào ES sau khi lưu PostgreSQL thành công
    // Chỉ index khi status = PUBLISHED
    // (DRAFT products không cần search)
    if (product.status === 'PUBLISHED') {
      // Fire-and-forget — không block response
      // Nếu ES down → không fail user request, chỉ log warning
      this.productSearchService
        .indexProduct(this.toSearchDocument(product))
        .catch((err) =>
          this.logger.warn(`ES sync failed for product ${product.id}: ${err.message}`),
        );
    }

    return { id: product.id };
  }

  private toSearchDocument(product: any): ProductSearchDocument {
    return {
      id: product.id,
      name: product.name,
      description: product.description,
      priceInCents: product.priceInCents,
      priceCurrency: product.priceCurrency,
      stock: product.stock,
      status: product.status,
      categoryId: product.category.id,
      categoryName: product.category.name,
      sellerId: product.seller.id,
      sellerName: product.seller.shopName,
      thumbnailKey: product.images[0]?.storageKey ?? null,
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
    };
  }
}
```

**Chiến lược B: Outbox Pattern (Phase 8)** — reliable, eventual consistency  
**Chiến lược C: Debezium CDC** — real-time, không cần code sync, complex ops

Trong phỏng vấn, đề cập cả 3 và giải thích tại sao chọn A cho Phase này.

#### Bước 6: Search Controller

```typescript
// src/modules/search/search.controller.ts

import { Controller, Get, Query } from '@nestjs/common';
import { ProductSearchService } from './product-search.service';
import { SearchProductsDto } from './dto/search-products.dto';
import { MinioService } from '@modules/storage/minio.service';

@Controller('search')
export class SearchController {
  constructor(
    private readonly searchService: ProductSearchService,
    private readonly minio: MinioService,
  ) {}

  @Get('products')
  async searchProducts(@Query() dto: SearchProductsDto) {
    const result = await this.searchService.searchProducts(dto);

    // Enrich thumbnails với presigned URLs
    const enrichedHits = await Promise.all(
      result.hits.map(async (hit) => ({
        ...hit,
        thumbnail: hit.thumbnailKey
          ? await this.minio.getPresignedUrl(hit.thumbnailKey, 3600)
          : null,
        // Không expose thumbnailKey — internal field
        thumbnailKey: undefined,
      })),
    );

    return {
      items: enrichedHits,
      total: result.total,
      aggregations: result.aggregations,
      pagination: {
        nextCursor: result.nextCursor,
        hasNextPage: result.nextCursor !== null,
        limit: dto.limit ?? 20,
      },
    };
  }

  /**
   * Autocomplete endpoint — dùng cho search bar suggestions
   * Response nhanh hơn full search (chỉ return names, không aggregation)
   */
  @Get('autocomplete')
  async autocomplete(@Query('q') query: string) {
    if (!query || query.trim().length < 2) {
      return { suggestions: [] };
    }

    const response = await this.searchService.searchProducts({
      query: query.trim(),
      limit: 5,  // Chỉ cần 5 suggestions
    });

    return {
      suggestions: response.hits.map((h) => ({
        id: h.id,
        name: h.name,
        categoryName: h.categoryName,
      })),
    };
  }
}
```

---

## 2. PostgreSQL Index Strategy

### WHY — Giải thích từ gốc rễ

**B-Tree Index (mặc định)** — PostgreSQL dùng B-Tree cho hầu hết trường hợp:
- Tìm kiếm exact: `WHERE id = 'abc'` → O(log N)
- Range query: `WHERE price BETWEEN 100 AND 500` → O(log N + K)
- Sort: `ORDER BY created_at` → không cần sort lại nếu có index

**Khi nào index không được dùng:**
1. `WHERE LOWER(name) = 'samsung'` — function trên column → không dùng index trên `name`
2. `WHERE name LIKE '%samsung%'` — leading wildcard → không dùng index
3. Selectivity quá thấp: column có 2 values (true/false) → index không hiệu quả
4. Composite index sai thứ tự: index `(a, b)` nhưng query `WHERE b = ?` → không dùng được

**Composite Index và "Leftmost Prefix Rule":**

Index `(status, created_at)` được dùng cho:
- `WHERE status = 'PUBLISHED'` ✅
- `WHERE status = 'PUBLISHED' AND created_at > '2024-01-01'` ✅
- `WHERE status = 'PUBLISHED' ORDER BY created_at` ✅

Không được dùng cho:
- `WHERE created_at > '2024-01-01'` ❌ (thiếu prefix `status`)

### HOW — Implement từng bước

#### Bước 1: Phân tích queries phổ biến

```typescript
// src/modules/product/product-queries.analysis.ts
// File này chỉ để document — không chạy

/**
 * QUERY ANALYSIS — liệt kê tất cả queries và index cần thiết
 *
 * 1. List published products (homepage, category page)
 *    WHERE status = 'PUBLISHED' AND deleted_at IS NULL
 *    ORDER BY created_at DESC
 *    → Index: (status, deleted_at, created_at DESC)
 *
 * 2. Seller's products
 *    WHERE seller_id = ? AND deleted_at IS NULL
 *    ORDER BY created_at DESC
 *    → Index: (seller_id, deleted_at, created_at DESC)
 *
 * 3. Category listing với price filter
 *    WHERE category_id = ? AND status = 'PUBLISHED'
 *    AND price_in_cents BETWEEN ? AND ?
 *    → Index: (category_id, status, price_in_cents)
 *
 * 4. Flash sale products (Phase 7)
 *    WHERE flash_sale_id = ? AND status = 'ACTIVE'
 *    → Index: (flash_sale_id, status)
 *
 * 5. Order lookup by user
 *    WHERE user_id = ? ORDER BY created_at DESC
 *    → Index: (user_id, created_at DESC)
 */
```

#### Bước 2: Prisma schema với indexes được tối ưu

```prisma
// prisma/models/product.prisma (cập nhật từ Phase 5)

model Product {
  id            String        @id @default(cuid())
  sellerId      String
  categoryId    String
  name          String
  description   String        @db.Text
  priceInCents  Int
  priceCurrency String        @default("VND")
  stock         Int           @default(0)
  status        ProductStatus @default(DRAFT)
  deletedAt     DateTime?
  createdAt     DateTime      @default(now())
  updatedAt     DateTime      @updatedAt

  seller    Seller         @relation(fields: [sellerId], references: [id])
  category  Category       @relation(fields: [categoryId], references: [id])
  images    ProductImage[]

  // ─── Indexes ─────────────────────────────────────────────────────

  // Query 1: Homepage listing
  // WHERE status = 'PUBLISHED' AND deletedAt IS NULL ORDER BY createdAt DESC
  @@index([status, deletedAt, createdAt(sort: Desc)])

  // Query 2: Seller dashboard
  // WHERE sellerId = ? AND deletedAt IS NULL ORDER BY createdAt DESC
  @@index([sellerId, deletedAt, createdAt(sort: Desc)])

  // Query 3: Category + price filter
  // WHERE categoryId = ? AND status = 'PUBLISHED' AND priceInCents BETWEEN ? AND ?
  @@index([categoryId, status, priceInCents])

  // Partial index concept (Prisma không support trực tiếp, dùng raw SQL migration)
  // CREATE INDEX idx_products_published ON products(created_at DESC)
  // WHERE status = 'PUBLISHED' AND deleted_at IS NULL;
  // → Index nhỏ hơn nhiều vì chỉ index PUBLISHED products
}

model Order {
  id          String      @id @default(cuid())
  userId      String
  status      OrderStatus
  totalAmount Int
  createdAt   DateTime    @default(now())
  updatedAt   DateTime    @updatedAt

  items       OrderItem[]

  // Query: user order history
  @@index([userId, createdAt(sort: Desc)])
  // Query: admin order management by status
  @@index([status, createdAt(sort: Desc)])
}

model FlashSaleItem {
  id          String    @id @default(cuid())
  flashSaleId String
  productId   String
  stock       Int
  soldCount   Int       @default(0)
  priceInCents Int
  status      String    @default("ACTIVE")

  // Query: flash sale items
  @@index([flashSaleId, status])
  // Query: check product in flash sale
  @@index([productId, flashSaleId])
}
```

#### Bước 3: Raw SQL migration cho partial index

Prisma không support partial index syntax trực tiếp. Dùng raw SQL trong migration:

```sql
-- prisma/migrations/20240115_add_partial_indexes/migration.sql

-- Partial index: chỉ index PUBLISHED products chưa bị xóa
-- Index size giảm ~80% nếu 80% products là DRAFT/ARCHIVED
CREATE INDEX CONCURRENTLY idx_products_published_cursor
ON products(created_at DESC, id DESC)
WHERE status = 'PUBLISHED' AND deleted_at IS NULL;

-- Partial index cho seller active products
CREATE INDEX CONCURRENTLY idx_products_seller_published
ON products(seller_id, created_at DESC)
WHERE status = 'PUBLISHED' AND deleted_at IS NULL;

-- GIN index cho full-text search (nếu không dùng Elasticsearch)
-- CREATE INDEX idx_products_fts ON products USING GIN(to_tsvector('simple', name || ' ' || description));

-- Index cho foreign keys (Prisma relationMode = "prisma" không tạo FK index tự động!)
CREATE INDEX CONCURRENTLY idx_product_images_product_id ON product_images(product_id, sort_order);
CREATE INDEX CONCURRENTLY idx_order_items_order_id ON order_items(order_id);
CREATE INDEX CONCURRENTLY idx_order_items_product_id ON order_items(product_id);
```

**Tại sao `CONCURRENTLY`?** `CREATE INDEX` thông thường lock toàn bộ table. `CONCURRENTLY` build index trong background mà không block reads/writes — bắt buộc cho production.

#### Bước 4: EXPLAIN ANALYZE wrapper để debug

```typescript
// src/common/prisma/explain.service.ts
// Chỉ dùng trong development

import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';

@Injectable()
export class ExplainService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Chạy EXPLAIN ANALYZE cho một query và parse kết quả.
   * Dùng trong development để verify index usage.
   *
   * Example output:
   * {
   *   planningTime: 0.5,
   *   executionTime: 2.3,
   *   totalCost: 1234,
   *   indexUsed: 'idx_products_published_cursor',
   *   rows: 20,
   *   seqScan: false, // Nếu true → thiếu index!
   * }
   */
  async explainQuery(sql: string, params: any[] = []): Promise<ExplainResult> {
    const result = await this.prisma.$queryRawUnsafe<any[]>(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`,
      ...params,
    );

    const plan = result[0]['QUERY PLAN'][0];

    return {
      planningTime: plan['Planning Time'],
      executionTime: plan['Execution Time'],
      totalCost: plan['Plan']['Total Cost'],
      rows: plan['Plan']['Actual Rows'],
      // Kiểm tra có Seq Scan không — cảnh báo thiếu index
      seqScan: JSON.stringify(plan).includes('Seq Scan'),
      rawPlan: plan,
    };
  }

  /**
   * Convenience method: explain một Prisma query.
   * Dùng khi debug slow queries.
   */
  async explainPrismaCount(model: string, where: any): Promise<void> {
    // Không implement trực tiếp vì cần SQL thô
    // Thay vào đó, bật query logging:
    console.log('Enable query logging in PrismaService constructor:');
    console.log('log: ["query", "info", "warn", "error"]');
  }
}
```

#### Bước 5: Query performance monitoring

```typescript
// src/common/prisma/prisma.service.ts (cập nhật)

import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  private readonly logger = new Logger(PrismaService.name);
  private readonly SLOW_QUERY_THRESHOLD_MS = 100;

  constructor(private readonly config: ConfigService) {
    super({
      log: [
        { emit: 'event', level: 'query' },
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
      ],
      datasources: {
        db: {
          url: config.get<string>('database.url'),
        },
      },
    });
  }

  async onModuleInit(): Promise<void> {
    // Log slow queries
    // @ts-ignore — Prisma event type
    this.$on('query', (e: { query: string; duration: number }) => {
      if (e.duration > this.SLOW_QUERY_THRESHOLD_MS) {
        this.logger.warn(
          `SLOW QUERY (${e.duration}ms): ${e.query.substring(0, 200)}`,
        );
        // Production: send to APM (Datadog, New Relic)
      }
    });

    await this.$connect();
  }
}
```

---

## 3. N+1 Problem — Detection và Prevention

### WHY — Giải thích từ gốc rễ

**N+1 xảy ra như thế nào với Prisma:**

```typescript
// Controller gọi service
const products = await prisma.product.findMany({ take: 20 });

// Sau đó access relation → Prisma lazy load
for (const p of products) {
  console.log(p.seller.shopName); // 1 query mỗi access!
  // ↑ TypeScript không báo lỗi — chỉ thấy khi chạy
}
// Total: 1 + 20 = 21 queries
```

**Tại sao khó phát hiện:**
- TypeScript type system không distinguish "loaded relation" vs "lazy relation"
- ORM access pattern trông giống nhau: `product.seller.shopName`
- Chỉ thấy được khi enable query logging

**Công thức tính impact:**
```
N+1 overhead = N × (network_roundtrip + query_execution)
             = 100 × (0.5ms + 0.2ms)
             = 70ms overhead chỉ từ N+1
```

Với N = 1000 (list lớn hoặc background job): 700ms wasted.

### HOW — Implement từng bước

#### Bước 1: Detect N+1 với Prisma query counter

```typescript
// src/common/prisma/query-counter.ts
// Middleware đếm queries per request

import { Prisma } from '@prisma/client';
import { RequestContext } from '@common/context/request-context';
import { Logger } from '@nestjs/common';

const logger = new Logger('QueryCounter');
const N_PLUS_ONE_THRESHOLD = 10; // Cảnh báo nếu > 10 queries/request

export function queryCounterMiddleware(): Prisma.Middleware {
  return async (params, next) => {
    // Lấy counter từ request context
    const ctx = RequestContext.get();
    if (ctx) {
      ctx.queryCount = (ctx.queryCount ?? 0) + 1;
    }

    const result = await next(params);

    // Log sau mỗi request (implement trong interceptor)
    return result;
  };
}

// src/common/interceptors/query-count.interceptor.ts
import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';

@Injectable()
export class QueryCountInterceptor implements NestInterceptor {
  private readonly logger = new Logger('QueryCount');

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const ctx = RequestContext.get();
    if (ctx) ctx.queryCount = 0;

    return next.handle().pipe(
      tap(() => {
        const count = ctx?.queryCount ?? 0;
        if (count > N_PLUS_ONE_THRESHOLD) {
          const req = context.switchToHttp().getRequest();
          this.logger.warn(
            `Potential N+1: ${count} queries for ${req.method} ${req.url}`,
          );
        }
      }),
    );
  }
}
```

#### Bước 2: Patterns để prevent N+1

**Pattern 1: Eager loading với `include`**

```typescript
// ❌ N+1
const orders = await prisma.order.findMany({ where: { userId } });
for (const order of orders) {
  // Mỗi access → 1 query
  const items = await prisma.orderItem.findMany({ where: { orderId: order.id } });
}

// ✅ Eager loading — 1 query với JOIN
const orders = await prisma.order.findMany({
  where: { userId },
  include: {
    items: {
      include: {
        product: {
          select: { id: true, name: true, priceInCents: true },
        },
      },
    },
  },
});
```

**Pattern 2: Select chỉ fields cần thiết**

```typescript
// ❌ Over-fetching — lấy tất cả columns kể cả không dùng
const products = await prisma.product.findMany({
  include: { seller: true }, // Lấy tất cả seller fields kể cả sensitive data
});

// ✅ Chỉ select fields cần thiết
const products = await prisma.product.findMany({
  select: {
    id: true,
    name: true,
    priceInCents: true,
    seller: {
      select: {
        id: true,
        shopName: true,
        // Không lấy: email, phone, bankAccount, etc.
      },
    },
  },
});
```

**Pattern 3: DataLoader pattern cho GraphQL / phức tạp**

```typescript
// src/common/dataloader/seller.dataloader.ts
// Batch multiple seller queries thành 1

import DataLoader from 'dataloader';
import { Injectable, Scope } from '@nestjs/common';
import { PrismaService } from '@common/prisma/prisma.service';

@Injectable({ scope: Scope.REQUEST }) // Request-scoped — mới mỗi request
export class SellerDataLoader {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * DataLoader batch: nhận nhiều seller IDs → 1 query
   * Tự động deduplicate IDs
   */
  readonly loader = new DataLoader<string, Seller>(
    async (sellerIds: readonly string[]) => {
      const sellers = await this.prisma.seller.findMany({
        where: { id: { in: [...sellerIds] } },
        select: { id: true, shopName: true },
      });

      // Map kết quả theo thứ tự input IDs
      const sellerMap = new Map(sellers.map((s) => [s.id, s]));
      return sellerIds.map(
        (id) => sellerMap.get(id) ?? new Error(`Seller ${id} not found`),
      );
    },
    {
      // Batch tất cả calls trong cùng 1 tick của event loop
      batchScheduleFn: (callback) => setTimeout(callback, 0),
    },
  );
}

// Sử dụng:
// const seller = await sellerDataLoader.loader.load(product.sellerId);
// 100 calls → 1 query với IN (id1, id2, ..., id100)
```

**Pattern 4: Aggregate trong DB, không trong application**

```typescript
// ❌ Aggregate trong code (N+1)
const sellers = await prisma.seller.findMany();
for (const seller of sellers) {
  // 1 query per seller
  const productCount = await prisma.product.count({
    where: { sellerId: seller.id },
  });
  seller.productCount = productCount;
}

// ✅ Aggregate trong DB — 1 query
const sellers = await prisma.seller.findMany({
  select: {
    id: true,
    shopName: true,
    _count: {
      select: { products: true }, // COUNT trong SQL
    },
  },
});
// sellers[0]._count.products = 42
```

---

## 4. Bulk Reindex — đồng bộ PostgreSQL → Elasticsearch

### WHY

Khi nào cần reindex:
- Lần đầu setup ES (index trống)
- Thay đổi mapping (phải reindex toàn bộ)
- ES data bị corrupt
- Migration: thêm field mới vào tất cả documents

### HOW

```typescript
// src/modules/search/reindex.command.ts
// CLI command để chạy reindex: npx ts-node -e "require('./reindex').run()"

import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { ProductSearchService } from './product-search.service';
import { PrismaService } from '@common/prisma/prisma.service';
import { Logger } from '@nestjs/common';

const logger = new Logger('Reindex');
const BATCH_SIZE = 500; // Documents per batch

async function run() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const prisma = app.get(PrismaService);
  const searchService = app.get(ProductSearchService);

  try {
    logger.log('Starting bulk reindex...');

    const total = await prisma.product.count({
      where: { status: 'PUBLISHED', deletedAt: null },
    });
    logger.log(`Total products to index: ${total}`);

    let indexed = 0;
    let errors = 0;
    let cursor: string | undefined;

    // Process in batches — không load toàn bộ vào memory
    while (true) {
      const batch = await prisma.product.findMany({
        where: {
          status: 'PUBLISHED',
          deletedAt: null,
          ...(cursor && { id: { gt: cursor } }),
        },
        orderBy: { id: 'asc' }, // Consistent ordering for cursor
        take: BATCH_SIZE,
        select: {
          id: true,
          name: true,
          description: true,
          priceInCents: true,
          priceCurrency: true,
          stock: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          category: { select: { id: true, name: true } },
          seller: { select: { id: true, shopName: true } },
          images: {
            take: 1,
            orderBy: { sortOrder: 'asc' },
            select: { storageKey: true },
          },
        },
      });

      if (batch.length === 0) break;

      const documents = batch.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        priceInCents: p.priceInCents,
        priceCurrency: p.priceCurrency,
        stock: p.stock,
        status: p.status,
        categoryId: p.category.id,
        categoryName: p.category.name,
        sellerId: p.seller.id,
        sellerName: p.seller.shopName,
        thumbnailKey: p.images[0]?.storageKey ?? null,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      }));

      const result = await searchService.bulkReindex(documents);
      indexed += result.indexed;
      errors += result.errors;

      cursor = batch[batch.length - 1].id;

      const progress = Math.round((indexed / total) * 100);
      logger.log(`Progress: ${indexed}/${total} (${progress}%) — Errors: ${errors}`);

      // Rate limit — không overwhelm ES
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    logger.log(`Reindex complete: ${indexed} indexed, ${errors} errors`);
  } finally {
    await app.close();
  }
}

run().catch(console.error);
```

---

## ⚠️ PITFALLS

### PITFALL 1: Analyze mapping sai → search không hoạt động

**❌ WRONG:**
```json
{
  "mappings": {
    "properties": {
      "name": { "type": "keyword" }
    }
  }
}
```

**Tại sao sai:**
- `keyword` type → exact match chỉ, không tokenize
- Search "Samsung" → không match "Samsung Galaxy S24"
- Search "samsung" (lowercase) → không match "Samsung" (case-sensitive)
- Không thể dùng full-text search, no BM25 scoring

**✅ CORRECT:**
```json
{
  "mappings": {
    "properties": {
      "name": {
        "type": "text",
        "analyzer": "vietnamese_analyzer",
        "fields": {
          "keyword": { "type": "keyword" }
        }
      }
    }
  }
}
```
`text` để search, `name.keyword` để sort và aggregation.

---

### PITFALL 2: Dùng `from`/`size` pagination trong Elasticsearch

**❌ WRONG:**
```typescript
// Offset pagination trong ES
const result = await es.search({
  body: {
    from: page * pageSize,  // KHÔNG BAO GIỜ làm thế này!
    size: pageSize,
    query: { ... },
  },
});
```

**Tại sao sai:**
- ES giữ toàn bộ `from + size` documents trong memory của mỗi shard
- `from: 10000, size: 20` → ES load 10,020 documents vào heap → OOM với cluster nhỏ
- ES default reject `from + size > 10,000` (index.max_result_window)
- Performance giống offset pagination của PostgreSQL

**✅ CORRECT: `search_after`**
```typescript
const result = await es.search({
  body: {
    size: pageSize,
    query: { ... },
    sort: [{ _score: 'desc' }, { id: 'desc' }], // Tiebreaker bắt buộc
    search_after: lastSortValues, // Từ item cuối trang trước
  },
});
// Lưu result.hits.hits[-1].sort làm cursor cho trang tiếp theo
```

---

### PITFALL 3: Index tất cả columns không cần thiết

**❌ WRONG:**
```prisma
model Product {
  @@index([id])          // Primary key đã có index!
  @@index([name])        // LIKE '%..%' không dùng được index
  @@index([description]) // Không bao giờ query trực tiếp
  @@index([priceInCents]) // Selectivity thấp nếu filter thêm conditions khác
  @@index([status])      // Chỉ 5 values — low selectivity
}
```

**Tại sao sai:**
- Mỗi index tốn disk space (index = copy của data)
- Index làm **chậm** INSERT/UPDATE/DELETE vì phải maintain tất cả indexes
- PostgreSQL chọn index plan — quá nhiều indexes gây confusion cho planner
- `@@index([name])` với LIKE '%..%' không dùng được → index vô nghĩa

**✅ CORRECT — Chỉ index theo query patterns:**
```prisma
model Product {
  // Composite index theo actual query patterns
  @@index([status, deletedAt, createdAt(sort: Desc)]) // Homepage listing
  @@index([sellerId, deletedAt, createdAt(sort: Desc)]) // Seller dashboard
  @@index([categoryId, status, priceInCents])           // Category + price filter
}
```

---

### PITFALL 4: Không dùng `CONCURRENTLY` khi tạo index production

**❌ WRONG:**
```sql
-- Lock toàn bộ table trong quá trình tạo index!
CREATE INDEX idx_products_status ON products(status);
-- Với 1M rows → lock ~30 giây → downtime!
```

**Tại sao sai:**
- `CREATE INDEX` mặc định lấy `SHARE` lock
- Không có READ nào được thực hiện trong thời gian này
- Với bảng lớn: 30 giây → 5 phút → production downtime

**✅ CORRECT:**
```sql
-- CONCURRENTLY: build index trong background, không block reads/writes
CREATE INDEX CONCURRENTLY idx_products_status
ON products(status, deleted_at, created_at DESC)
WHERE status = 'PUBLISHED' AND deleted_at IS NULL;
-- Lâu hơn (~2x) nhưng zero downtime
```

**Lưu ý:** `CONCURRENTLY` không thể chạy trong transaction block. Nếu dùng Prisma migration, phải thêm migration thủ công với `CONCURRENTLY`.

---

### PITFALL 5: Sync ES đồng bộ trong transaction → data inconsistency

**❌ WRONG:**
```typescript
await this.prisma.$transaction(async (tx) => {
  const product = await tx.product.create({ data: { ... } });

  // ES sync TRONG transaction!
  await this.es.index({
    index: 'products',
    id: product.id,
    document: product,
  });
  // Nếu ES timeout → transaction rollback → product không được tạo
  // Nhưng ES đã index → data inconsistency!
});
```

**Tại sao sai:**
- ES và PostgreSQL là hai hệ thống khác nhau — không share transaction
- ES timeout trong transaction → PostgreSQL rollback → nhưng ES document vẫn tồn tại
- Search sẽ trả về product không tồn tại trong DB

**✅ CORRECT — Sync sau khi transaction commit:**
```typescript
// Tạo product trong transaction
const product = await this.prisma.$transaction(async (tx) => {
  return tx.product.create({ data: { ... } });
});

// AFTER transaction commits thành công → sync ES
// Fire-and-forget + retry nếu fail
this.productSearchService
  .indexProduct(toSearchDocument(product))
  .catch((err) => {
    // Log error, schedule retry
    // Eventual consistency: ES sẽ được sync sau
    this.logger.warn(`ES sync failed, will retry: ${err.message}`);
    this.retryQueue.add('sync-product', { productId: product.id });
  });
```

---

### PITFALL 6: Composite index sai thứ tự

**❌ WRONG:**
```prisma
// Index (created_at, seller_id) — sai thứ tự!
@@index([createdAt(sort: Desc), sellerId])
```

Query:
```sql
WHERE seller_id = 'abc' ORDER BY created_at DESC
```

PostgreSQL không thể dùng index này vì `seller_id` không phải leftmost column.

**✅ CORRECT:**
```prisma
// Index (seller_id, created_at) — seller_id là leftmost
@@index([sellerId, createdAt(sort: Desc)])
```

Query `WHERE seller_id = 'abc' ORDER BY created_at DESC` dùng index seek trực tiếp.

**Rule của ngón tay cái:**
- Equality conditions trước: `WHERE seller_id = ?` → `seller_id` làm first column
- Range/sort conditions sau: `ORDER BY created_at` → `created_at` làm last column
- Thứ tự: **Equality → Range → Sort**

---

## ✅ Tiêu chí hoàn thành — Demo được

### Elasticsearch
- [ ] `GET /search/products?q=điện thoại` trả về kết quả có relevance scoring
- [ ] `GET /search/products?q=dien thoai` (không dấu) vẫn tìm được "điện thoại"
- [ ] `GET /search/products?q=điện thoai` (typo) vẫn tìm được (fuzzy)
- [ ] `GET /search/autocomplete?q=Sam` trả về ["Samsung Galaxy S24", "Samsung A54"...]
- [ ] Filter kết hợp: `?q=samsung&categoryId=phone&minPrice=5000000` hoạt động
- [ ] Response có `aggregations.categories` (category counts cho faceted filter)
- [ ] Cursor pagination hoạt động: dùng `nextCursor` lấy trang tiếp
- [ ] Tạo product mới → xuất hiện trong search kết quả (sync hoạt động)

### PostgreSQL Indexes
- [ ] `EXPLAIN ANALYZE` cho homepage listing → thấy Index Scan, không Seq Scan
- [ ] `EXPLAIN ANALYZE` cho seller dashboard → Index Scan trên `(seller_id, created_at)`
- [ ] Partial index tồn tại trong database
- [ ] Slow query log (> 100ms) được print trong console

### N+1 Prevention
- [ ] List 20 products với seller + images → tổng queries ≤ 5 (verify từ query log)
- [ ] Query counter interceptor log khi có > 10 queries/request
- [ ] Seller dashboard không có N+1 khi load product count

### Reindex
- [ ] `npx ts-node reindex.command.ts` chạy thành công, index toàn bộ products
- [ ] Reindex idempotent — chạy 2 lần không duplicate

---

## ❓ Câu hỏi phỏng vấn

### 🔥 Q1: Tại sao dùng Elasticsearch thay vì PostgreSQL Full-Text Search? Khi nào không cần ES?

**Answer mẫu:**

PostgreSQL FTS đủ cho:
- Search đơn ngôn ngữ (tiếng Anh) không cần fuzzy
- Data < 100k documents
- Team không muốn operational complexity
- Search không phải core feature

Elasticsearch cần khi:
- Cần multilingual support (tiếng Việt, tiếng Nhật với tokenizer phức tạp)
- Faceted search + aggregations (category counts, price histograms)
- Fuzzy matching + typo tolerance
- Relevance tuning (boost theo field, function score)
- Horizontal scaling (nhiều shard)

Trong project này: Flash Sale platform là sàn TMĐT → search là core feature → ES justified.

**Trade-off phải nhắc:** ES thêm operational complexity (cluster management, sync strategy, OOM risk nếu cấu hình sai heap).

---

### 🔥 Q2: N+1 problem là gì? Làm sao detect và fix?

**Answer mẫu:**

N+1 xảy ra khi code thực hiện 1 query để lấy N rows, sau đó N queries riêng để load related data của mỗi row. Total: N+1 queries thay vì 2.

**Detect:**
1. Enable Prisma query logging: `log: [{ emit: 'event', level: 'query' }]`
2. Đếm queries per request — N+1 thường thấy pattern "query giống nhau lặp lại"
3. Middleware đếm queries và warn khi > threshold
4. Prisma có built-in `$on('query', callback)` hook

**Fix:**
1. `include` trong Prisma — eager loading với JOIN/IN
2. `select` chỉ fields cần thiết — tránh over-fetching
3. DataLoader pattern — batch nhiều calls thành 1 query
4. `_count` aggregate trong DB thay vì count trong code

**Key insight cho phỏng vấn:** N+1 không phải chỉ về performance — còn là về correctness. Trong transaction isolation, multiple queries có thể thấy khác state.

---

### 🔥 Q3: Giải thích Composite Index và leftmost prefix rule

**Answer mẫu:**

Composite index `(a, b, c)` được lưu trữ theo thứ tự sorted by `a`, rồi `b`, rồi `c`.

PostgreSQL có thể dùng index này cho:
- `WHERE a = ?` ✅ (leftmost prefix)
- `WHERE a = ? AND b = ?` ✅ (2 prefix đầu)
- `WHERE a = ? AND b = ? AND c = ?` ✅ (full index)
- `WHERE a = ? ORDER BY b` ✅ (equality rồi sort trên column tiếp theo)

Không thể dùng:
- `WHERE b = ?` ❌ (không có `a` prefix)
- `WHERE c = ?` ❌
- `WHERE b = ? AND c = ?` ❌

**Practical rule:** Đặt columns theo thứ tự: **Equality conditions trước → Range conditions → Sort conditions sau**.

Ví dụ query: `WHERE category_id = ? AND status = 'PUBLISHED' AND price BETWEEN ? AND ? ORDER BY created_at DESC`

→ Index: `(category_id, status, price_in_cents, created_at DESC)`

---

### Q4: Elasticsearch `search_after` vs `from/size` — tại sao phải dùng `search_after`?

**Answer mẫu:**

`from/size` (offset pagination) trong ES giống offset pagination của SQL:
- ES phải load `from + size` documents vào heap của mỗi shard
- `from: 10000` → 10,020 documents trong memory → OOM risk
- ES default hard limit: `from + size <= 10,000`
- Performance degradation theo `from` tăng

`search_after` là cursor-based:
- Dùng sort values của document cuối làm cursor: `search_after: [0.95, "abc123"]`
- ES chỉ load `size` documents — constant memory
- Performance không đổi dù cursor ở bao xa
- Yêu cầu: sort phải có tiebreaker unique (thường dùng `id` hoặc `_id`)

**Lưu ý cho phỏng vấn:** `search_after` không support "jump to page X" — đây là trade-off chấp nhận được cho infinite scroll / "load more" pattern phổ biến trong mobile apps.

---

### Q5: Làm thế nào sync data giữa PostgreSQL và Elasticsearch? Các chiến lược và trade-off?

**Answer mẫu:**

**Chiến lược 1: Synchronous (sau transaction)**
- Sau khi DB commit → gọi ES index API
- Pros: Simple, dễ implement
- Cons: Nếu ES down → data không được sync → diverge
- Phù hợp: MVP, traffic thấp

**Chiến lược 2: Outbox Pattern**
- Trong DB transaction: ghi thay đổi vào bảng `outbox`
- Background worker đọc outbox → sync ES → mark processed
- Pros: Guaranteed delivery, ES down không ảnh hưởng user
- Cons: Eventual consistency (delay vài giây), phức tạp hơn
- Phù hợp: Production với reliability requirement

**Chiến lược 3: Change Data Capture (Debezium)**
- Debezium đọc PostgreSQL WAL (Write-Ahead Log)
- Stream changes → Kafka → ES connector
- Pros: Zero application code, real-time, mọi thay đổi đều được capture
- Cons: Operational complexity cao (Debezium + Kafka + connector)
- Phù hợp: Large scale, nhiều consumers cần event stream

Trong project này dùng Chiến lược 1 cho Phase này, Phase 8 upgrade lên Chiến lược 2 (Outbox).

---

### Q6: Partial index là gì và khi nào dùng?

**Answer mẫu:**

Partial index là index chỉ áp dụng cho một subset của rows, defined bởi `WHERE` clause:

```sql
CREATE INDEX idx_products_published
ON products(created_at DESC)
WHERE status = 'PUBLISHED' AND deleted_at IS NULL;
```

**Tại sao dùng:**
- Tiết kiệm disk: nếu 20% products là PUBLISHED → index nhỏ hơn 5x
- Tốc độ cao hơn: index nhỏ → fit vào RAM → ít I/O
- Queries luôn filter `status = 'PUBLISHED'` → index này được dùng hoàn toàn

**Khi nào phù hợp:**
- Column có cardinality thấp (few distinct values: status, is_active)
- Application chỉ query một subset (active records, non-deleted records)
- Queries luôn include điều kiện filter đó trong WHERE

**Ví dụ thực tế:** Bảng orders có 10M rows nhưng orders với `status = 'PENDING'` chỉ 50k rows. Index partial cho PENDING thay vì full index → index nhỏ 200x, query nhanh hơn nhiều.

---

### Q7: Làm sao xử lý khi Elasticsearch down? Search vẫn hoạt động không?

**Answer mẫu:**

Có hai tình huống:

**1. ES down khi user search:**
```typescript
async searchProducts(dto: SearchProductsDto) {
  try {
    return await this.es.search({ ... });
  } catch (err) {
    this.logger.error(`ES unavailable: ${err.message}`);

    // Fallback: dùng PostgreSQL basic search
    // Kém hơn (không có relevance, không fuzzy) nhưng vẫn hoạt động
    return this.fallbackToPostgres(dto);
  }
}

private async fallbackToPostgres(dto: SearchProductsDto) {
  const products = await this.prisma.product.findMany({
    where: {
      status: 'PUBLISHED',
      deletedAt: null,
      ...(dto.query && {
        name: { contains: dto.query, mode: 'insensitive' },
      }),
    },
    take: dto.limit ?? 20,
  });
  return { items: products, total: products.length, aggregations: null };
}
```

**2. ES down khi write (sync fail):**
- Fire-and-forget sync → user không thấy error
- Log warning + schedule retry (BullMQ queue)
- Background job retry sync sau 1, 5, 15 phút
- Nếu vẫn fail → alert team → manual reindex

**Key point:** ES là "derived data" — PostgreSQL là source of truth. Worst case reindex từ PostgreSQL.

---

### Q8: BM25 là gì và ảnh hưởng thế nào đến search results?

**Answer mẫu:**

BM25 (Best Match 25) là ranking algorithm mặc định của Elasticsearch, cải tiến từ TF-IDF.

Hai yếu tố chính:

**TF (Term Frequency):** Từ xuất hiện nhiều trong document → score cao hơn. Nhưng BM25 có saturation — từ thứ 10 không quan trọng bằng từ thứ 2.

**IDF (Inverse Document Frequency):** Từ xuất hiện trong ít documents → quý hơn. "Điện thoại" xuất hiện 90% documents → IDF thấp. "OLED 120Hz ProMotion" xuất hiện 0.1% → IDF cao.

**Field length normalization:** Document ngắn rank cao hơn document dài với cùng TF.

**Thực tế:** Search "Samsung Galaxy" trên catalog:
- "Samsung Galaxy S24 Ultra" (tên ngắn, cả hai từ match) → score cao nhất
- Description 2000 chữ có "Samsung Galaxy" một lần → score thấp hơn

**Tuning:** Dùng `boost` để điều chỉnh:
```json
{
  "multi_match": {
    "query": "samsung",
    "fields": ["name^3", "description^1"]
  }
}
```
`name^3` → name match quan trọng gấp 3 lần description match.
