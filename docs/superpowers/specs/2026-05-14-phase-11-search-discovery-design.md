# Phase 11 — Search & Discovery (Enterprise Edition) Design

**Status**: Draft — pending user review
**Date**: 2026-05-14
**Depends on**: Phase 5.6 (ProductView CQRS read model) ✅, Phase 8.6 (Frontend buyer flow) ✅, Phase 10 (Notifications & real-time) ✅
**Drives**: Phase 12 (Promotions — search-aware), Phase 15 (Observability — full ELK stack)

---

## 1. Goal & Motivation

> Users can't buy what they can't find. Search = conversion.

Build production-grade search & discovery feature for the flash-sale platform. Replace the inevitable PostgreSQL `ILIKE '%query%'` antipattern with Elasticsearch-backed full-text search, faceted filtering, Vietnamese-aware tokenization, autocomplete, and resilient fallback when ES is down.

### Success criteria

- Users can search products from a global search bar on every page
- Vietnamese diacritics-insensitive ("dien thoai" matches "Điện Thoại")
- Faceted filters work: category, price range, rating
- Autocomplete with product hits + query suggestions
- Cursor pagination via `search_after` (no deep-pagination bug)
- Graceful degradation when ES is unavailable (Postgres FTS fallback)
- Sync latency P99 < 5s (DB commit → ES indexed)
- Search P99 latency < 500ms
- Zero-downtime reindex via index alias

### Non-goals (out of scope)

- Synonyms dictionary (defer — needs real query data to tune)
- Semantic search / embeddings (overkill, needs GPU)
- Search personalization / behavior-based ranking
- Multi-language (vi-only for now)
- Voice search / image search
- Filebeat + production log dashboards (→ Phase 15)
- Distributed tracing (→ Phase 15)
- A/B testing relevance configs (→ Phase 14)

---

## 2. Scope summary

| Category | In scope | Notes |
|---|---|---|
| **Core search** | ✅ MUST | BE + FE end-to-end |
| **Faceted search** | ✅ | Category + price + rating + nested SKU attributes |
| **Relevance tuning** | ✅ light | `function_score` (soldCount, avgRating, isFlashSale), fuzzy did-you-mean. **No synonyms.** |
| **Search analytics** | ✅ minimal | `search_log` table + cron aggregation + `/search/popular` endpoint. **No admin UI.** |

---

## 3. Architecture overview

### 3.1 High-level data flow

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          WRITE PATH (Producers)                          │
└─────────────────────────────────────────────────────────────────────────┘

  Seller updates product
        │
        ▼
  ProductService.update() ──┬──► UPDATE Product            (Postgres)
                            ├──► UPDATE ProductDetailView  (Postgres)
                            └──► INSERT OutboxEvent        (Postgres)
                                        │  COMMIT TX (atomic)
                                        ▼
                            OutboxRelay (cron 1s)
                                        │
                                        ▼
                            RabbitMQ exchange: search.events
                                        │
                                        ▼
                            SearchSyncConsumer (NestJS)
                                        │
                                        ▼
                            Elasticsearch: products index (via alias)

┌─────────────────────────────────────────────────────────────────────────┐
│                          READ PATH (Consumers)                           │
└─────────────────────────────────────────────────────────────────────────┘

  User search "iphone"
        │
        ▼
  GET /search?q=iphone&category=dien-tu&minPrice=10000000
        │
        ▼
  SearchController
        │
        ▼
  RateLimitGuard (60 req/min per IP, 120 per user)
        │
        ▼
  SearchService.search()
        │
        ▼
  Redis cache check (cache key: hash(q+filters), TTL 60s)
        │
        ├─ HIT  ──► return cached
        │
        └─ MISS ──► Circuit Breaker
                        │
                        ├─ CLOSED (ES healthy)
                        │     └─► Elasticsearch query
                        │           └─► hydrate → cache → return
                        │
                        └─ OPEN (ES sick)
                              └─► Postgres FTS fallback
                                    └─► degraded response
                                          (header X-Search-Degraded: true)
```

### 3.2 Backend module structure

```
backend/src/modules/search/
├── search.module.ts                  # imports ES, Redis, RabbitMQ
├── controllers/
│   ├── search.controller.ts          # GET /search, /search/suggest, /search/popular
│   └── search-admin.controller.ts    # POST /admin/search/reindex, /dlq/replay
├── services/
│   ├── search.service.ts             # main search + facets
│   ├── search-suggest.service.ts     # autocomplete (hybrid)
│   ├── search-sync.service.ts        # ES indexing logic (consumed by consumer)
│   ├── search-log.service.ts         # write SearchLog (fire-and-forget)
│   ├── search-fallback.service.ts    # Postgres FTS fallback
│   └── search-popular.service.ts     # daily aggregation cron
├── consumers/
│   └── search-sync.consumer.ts       # RabbitMQ subscriber for product.*
├── infrastructure/
│   ├── elasticsearch-client.provider.ts
│   ├── product-index.config.ts       # mappings + settings (vi_analyzer)
│   ├── product-index.bootstrap.ts    # ensure index exists on startup
│   ├── product-index.migrator.ts     # zero-downtime reindex
│   └── circuit-breaker.ts            # ES circuit breaker
├── dto/
│   ├── search-query.dto.ts
│   ├── search-result.dto.ts
│   ├── search-suggest.dto.ts
│   └── facet.dto.ts
└── domain/
    ├── search-result.ts              # value object
    └── ranking-strategy.ts           # function_score config
```

### 3.3 Frontend module structure

```
frontend/src/modules/search/
├── components/
│   ├── SearchBar.tsx                 # global header search bar (sticky)
│   ├── SearchAutocomplete.tsx        # dropdown: products + suggestions
│   ├── SearchPage.tsx                # /search?q=... layout
│   ├── SearchFiltersSidebar.tsx      # facets
│   ├── SearchFilterChips.tsx         # active filters bar
│   ├── SearchResultCard.tsx          # product card with highlights
│   ├── SearchEmptyState.tsx          # no result + did-you-mean
│   ├── SearchDegradedBanner.tsx      # banner khi ES down
│   └── SearchSkeleton.tsx
├── hooks/
│   ├── useSearchQuery.ts             # TanStack Query for search results
│   ├── useSearchSuggest.ts           # autocomplete (debounce 250ms, abort)
│   ├── useSearchUrlState.ts          # sync filters ↔ URL params
│   ├── useInfiniteSearch.ts          # cursor pagination
│   └── usePopularSearches.ts
├── services/
│   └── searchService.ts              # API client
└── types/
    └── search.types.ts
```

---

## 4. Elasticsearch index design

### 4.1 Alias strategy (zero-downtime reindex)

```
Logical alias:  products              ← app code chỉ dùng cái này
                    │
                    ▼ points to
Physical index: products_v1_20260514  ← versioned, immutable structure
```

**Reindex procedure**:
1. Create `products_v2_<date>` với mapping mới
2. Bulk reindex từ `products_v1` → `products_v2`
3. Verify count + sample query parity
4. Atomic alias swap (single `POST /_aliases`)
5. Delete `products_v1` sau 7 ngày

### 4.2 Index mapping

```json
{
  "settings": {
    "number_of_shards": 1,
    "number_of_replicas": 1,
    "analysis": {
      "analyzer": {
        "vi_analyzer": {
          "type": "custom",
          "tokenizer": "icu_tokenizer",
          "filter": ["lowercase", "icu_folding"]
        },
        "vi_search_analyzer": {
          "type": "custom",
          "tokenizer": "icu_tokenizer",
          "filter": ["lowercase", "icu_folding"]
        },
        "edge_ngram_analyzer": {
          "type": "custom",
          "tokenizer": "edge_ngram_tokenizer",
          "filter": ["lowercase", "icu_folding"]
        }
      },
      "tokenizer": {
        "edge_ngram_tokenizer": {
          "type": "edge_ngram",
          "min_gram": 2,
          "max_gram": 20,
          "token_chars": ["letter", "digit"]
        }
      }
    }
  },
  "mappings": {
    "dynamic": "strict",
    "properties": {
      "productId":     { "type": "keyword" },
      "shopId":        { "type": "keyword" },
      "categoryId":    { "type": "keyword" },
      "categoryPath":  { "type": "keyword" },
      "name": {
        "type": "text",
        "analyzer": "vi_analyzer",
        "search_analyzer": "vi_search_analyzer",
        "fields": {
          "autocomplete": { "type": "text", "analyzer": "edge_ngram_analyzer" },
          "raw":          { "type": "keyword" }
        }
      },
      "description":   { "type": "text", "analyzer": "vi_analyzer" },
      "minPrice":      { "type": "long" },
      "maxPrice":      { "type": "long" },
      "avgRating":     { "type": "float" },
      "reviewCount":   { "type": "integer" },
      "soldCount":     { "type": "integer" },
      "status":        { "type": "keyword" },
      "isFlashSale":   { "type": "boolean" },
      "isDeleted":     { "type": "boolean" },
      "thumbnailUrl":  { "type": "keyword", "index": false },
      "slug":          { "type": "keyword" },
      "skuAttributes": {
        "type": "nested",
        "properties": {
          "key":   { "type": "keyword" },
          "value": { "type": "keyword" }
        }
      },
      "createdAt":     { "type": "date" },
      "updatedAt":     { "type": "date" }
    }
  }
}
```

### 4.3 Document shape

```json
{
  "productId": "prod_01HZX...",
  "shopId": "shop_01HZA...",
  "categoryId": "cat_dien_thoai",
  "categoryPath": ["cat_dien_tu", "cat_dien_thoai"],
  "name": "iPhone 15 Pro Max 256GB",
  "description": "Apple iPhone 15 Pro Max chip A17 Pro...",
  "minPrice": 3299900000,
  "maxPrice": 3799900000,
  "avgRating": 4.8,
  "reviewCount": 1234,
  "soldCount": 5678,
  "status": "ACTIVE",
  "isFlashSale": false,
  "isDeleted": false,
  "thumbnailUrl": "https://...",
  "slug": "iphone-15-pro-max",
  "skuAttributes": [
    { "key": "color",   "value": "Natural Titanium" },
    { "key": "storage", "value": "256GB" }
  ],
  "createdAt": "2026-05-14T10:00:00Z",
  "updatedAt": "2026-05-14T10:30:00Z"
}
```

Money stored as `long` (cents) — consistent với `Money` value object.

### 4.4 Mapping decisions

| Decision | Rationale |
|---|---|
| `dynamic: strict` | Reject unknown fields → prevent schema drift |
| `name.autocomplete` (edge_ngram) | Dedicated subfield for autocomplete prefix match |
| `name.raw` (keyword) | Exact match for alphabetic sort + faceting |
| `categoryPath` array | Ancestor filtering (select parent → match descendants) |
| `skuAttributes` nested | Independent attribute documents per SKU |
| `minPrice/maxPrice` integer cents | Aligned với Money policy (Decimal cents → ES long) |
| Shards: 1 | Up to ~50M docs single shard suffices |
| Replicas: 1 (prod) / 0 (dev) | HA in production |

---

## 5. Search query DSL + ranking

### 5.1 Main search

Request:
```
GET /search?q=iphone+15&category=cat_dien_thoai&minPrice=10000000&maxPrice=50000000&rating=4&sort=relevance&cursor=...
```

ES query:
```json
{
  "query": {
    "function_score": {
      "query": {
        "bool": {
          "must": [{
            "multi_match": {
              "query": "iphone 15",
              "fields": ["name^3", "description"],
              "fuzziness": "AUTO",
              "operator": "and",
              "minimum_should_match": "75%"
            }
          }],
          "filter": [
            { "term":  { "isDeleted": false } },
            { "term":  { "status": "ACTIVE" } },
            { "term":  { "categoryPath": "cat_dien_thoai" } },
            { "range": { "minPrice": { "gte": 10000000 } } },
            { "range": { "maxPrice": { "lte": 50000000 } } },
            { "range": { "avgRating": { "gte": 4 } } }
          ]
        }
      },
      "functions": [
        { "field_value_factor": { "field": "soldCount", "factor": 0.1, "modifier": "log1p", "missing": 0 } },
        { "field_value_factor": { "field": "avgRating", "factor": 0.5, "modifier": "none", "missing": 3.5 } },
        { "filter": { "term": { "isFlashSale": true } }, "weight": 1.3 }
      ],
      "score_mode": "sum",
      "boost_mode": "multiply"
    }
  },
  "size": 24,
  "track_total_hits": 1000,
  "search_after": [12.34, "prod_01HZX"],
  "sort": [{ "_score": "desc" }, { "productId": "asc" }],
  "aggs": {
    "categories":   { "terms": { "field": "categoryPath", "size": 20 } },
    "price_ranges": { "range": { "field": "minPrice", "ranges": [
        { "to": 1000000 },
        { "from": 1000000, "to": 5000000 },
        { "from": 5000000, "to": 20000000 },
        { "from": 20000000 }
      ]}},
    "ratings":      { "range": { "field": "avgRating", "ranges": [
        { "from": 4 }, { "from": 3, "to": 4 }, { "from": 1, "to": 3 }
      ]}}
  },
  "highlight": {
    "fields": { "name": {} },
    "pre_tags": ["<mark>"],
    "post_tags": ["</mark>"]
  }
}
```

### 5.2 Sort options (user-facing)

| User selection | ES sort spec |
|---|---|
| Liên quan (default) | `_score desc, productId asc` |
| Bán chạy | `soldCount desc, _score desc` |
| Giá thấp → cao | `minPrice asc, productId asc` |
| Giá cao → thấp | `minPrice desc, productId asc` |
| Mới nhất | `createdAt desc, productId asc` |
| Đánh giá | `avgRating desc, reviewCount desc` |

### 5.3 Autocomplete `GET /search/suggest?q=iph`

Two parallel queries:

**Product hits** (top 5):
```json
{
  "query": { "match": { "name.autocomplete": { "query": "iph", "operator": "and" } } },
  "size": 5,
  "_source": ["productId", "name", "thumbnailUrl", "minPrice", "slug"]
}
```

**Query suggestions** (top 5, from `search_queries` aggregated index):
```json
{
  "query": { "prefix": { "query.raw": "iph" } },
  "size": 5,
  "sort": [{ "searchCount": "desc" }],
  "_source": ["query", "searchCount"]
}
```

Response shape:
```json
{
  "products": [...top 5 with image + price...],
  "suggestions": ["iphone 15", "iphone case", "iphone 14 pro"]
}
```

### 5.4 Did-you-mean (term suggester)

Triggered when main search returns < 3 hits:
```json
{
  "suggest": {
    "did_you_mean": {
      "text": "iphine",
      "term": { "field": "name", "suggest_mode": "popular", "max_edits": 2 }
    }
  }
}
```

### 5.5 Popular searches `GET /search/popular`

Daily cron (`@Cron('0 2 * * *')` — 02:00 UTC+7, low-traffic window) aggregates `search_log` into a derived Redis key:
```sql
SELECT query, COUNT(*) AS search_count
FROM search_log
WHERE created_at > NOW() - INTERVAL '7 days'
  AND result_count > 0
GROUP BY query
ORDER BY search_count DESC
LIMIT 20;
```
Cached Redis 1 hour (refresh on cron). Surfaced on homepage + empty state.

---

## 6. Sync pipeline detail

### 6.1 Write path (producer)

```
ProductService.create/update/delete(input)
  │
  ├─ BEGIN TRANSACTION
  │   ├─ INSERT/UPDATE Product (write model)
  │   ├─ INSERT/UPDATE ProductDetailView (CQRS read model from Phase 5.6)
  │   └─ INSERT OutboxEvent {
  │         eventType: 'search.product.upserted',  // or 'deleted'
  │         aggregateId: productId,
  │         payload: { productId },                 ← only ID, no full doc
  │         createdAt: now()
  │      }
  └─ COMMIT  ✅
```

Why payload contains only `productId`: avoid stale data in queue. Consumer always reads latest from DB.

### 6.2 Relay (existing OutboxRelay infra)

```
OutboxRelay (cron @EVERY_SECOND)
  ├─ SELECT * FROM outbox_event
  │     WHERE published_at IS NULL
  │       AND event_type LIKE 'search.%'
  │     LIMIT 100
  │     FOR UPDATE SKIP LOCKED         ← multi-instance safe
  ├─ Wrap MessageEnvelope: { messageId, correlationId, version: 1, payload, occurredAt }
  ├─ rabbitmq.publish('search.events', routingKey, envelope)
  └─ UPDATE outbox_event SET published_at = now()
```

### 6.3 Consume (SearchSyncConsumer)

```
@RabbitSubscribe({
  queue: 'search.sync.product',
  routingKey: ['search.product.upserted', 'search.product.deleted'],
  prefetch: 50
})
async onMessage(msg) {
  // 1. Idempotency
  const acquired = await redis.set(`processed:${msg.messageId}`, '1', 'EX', 86400, 'NX');
  if (!acquired) { ack(); return; }  // already processed

  // 2. Process
  if (msg.eventType === 'search.product.upserted') {
    const doc = await this.productDetailViewRepo.findById(msg.payload.productId);
    if (!doc) {
      // soft-deleted between emit and consume → delete from ES
      await this.es.delete({ index: 'products', id: msg.payload.productId, ignore: [404] });
    } else {
      const searchDoc = this.toSearchDocument(doc);
      await this.es.index({ index: 'products', id: doc.productId, document: searchDoc, refresh: false });
    }
  } else if (msg.eventType === 'search.product.deleted') {
    await this.es.delete({ index: 'products', id: msg.payload.productId, ignore: [404] });
  }

  // 3. Ack
}

// Error handling:
// - 5xx/timeout → nack(requeue=true) → exponential backoff (1s, 5s, 30s, ...) → DLQ after 5 retries
// - 4xx (mapping error) → log + ack (avoid poison loop) → publish to manual_review_queue
```

### 6.4 DLQ handling

```
DLQWatcher (cron @EVERY_5_MINUTES)
  ├─ Read DLQ size, log structured metric `search_sync_dlq_size`
  ├─ Log warning when size > 100 (Slack/PagerDuty integration → Phase 15)
  └─ Admin endpoint: POST /admin/search/dlq/replay
        → drain DLQ back into main queue
```

Phase 11 logs the metric; Phase 15 wires up alert routing.

### 6.5 Sync latency expectation

```
T+0ms:    Seller click "Save product"
T+50ms:   DB commit (200 returned to user)
T+1s:     OutboxRelay pickup
T+1.1s:   Published to RabbitMQ
T+1.2s:   Consumer receive
T+1.3s:   Read ProductDetailView
T+1.5s:   ES indexed
T+2.5s:   ES refresh visible to search
─────────
TOTAL: P50 ≈ 2-3 seconds, P99 < 5s
```

User UX: "Vừa tạo product → search chưa thấy ngay" is acceptable (eventual consistency).

### 6.6 Reindex (zero-downtime)

Admin endpoint:
```
POST /admin/search/reindex
  body: { targetVersion: 'v2_20260601', fullBackfill?: boolean }
```

Procedure:
1. Create `products_v2_<date>` with new mapping
2. Stream from `ProductDetailView` (cursor pagination 500/batch)
3. Bulk index to v2 (parallel 4 workers, ~10k docs/sec)
4. Verify count matches Postgres
5. Atomic alias swap
6. Schedule delete v1 after 7 days

App code never changes — always uses alias `products`.

### 6.7 Backfill (initial population)

Same as reindex but source is `Product` table directly:
```
POST /admin/search/reindex { fullBackfill: true }
```

---

## 7. Error handling, resilience, observability

### 7.1 Circuit Breaker (ES read path)

```typescript
{
  failureThreshold: 5,
  resetTimeout: 30_000,
  halfOpenMaxAttempts: 3,
  successThreshold: 2,
  timeout: 1_000,
  errorFilter: (err) => err.statusCode >= 500 || err.name === 'TimeoutError'
}
```

States:
```
CLOSED ─5 fails─► OPEN ─30s wait─► HALF_OPEN ─2 success─► CLOSED
                                       │
                                       └─1 fail─► OPEN
```

### 7.2 Postgres FTS fallback

Migration:
```sql
ALTER TABLE product_detail_view
  ADD COLUMN search_vector tsvector
    GENERATED ALWAYS AS (
      to_tsvector('simple',
        unaccent(coalesce(name, '')) || ' ' ||
        unaccent(coalesce(description, ''))
      )
    ) STORED;

CREATE INDEX idx_pdv_search_vector ON product_detail_view USING GIN (search_vector);
```

Fallback query:
```typescript
async fallbackSearch(query: string, filters: Filters) {
  const tsquery = query
    .split(/\s+/)
    .map((w) => `${unaccent(w)}:*`)
    .join(' & ');

  return prisma.$queryRaw`
    SELECT
      product_id, name, min_price, max_price, thumbnail_url, slug,
      ts_rank(search_vector, to_tsquery('simple', ${tsquery})) AS score
    FROM product_detail_view
    WHERE search_vector @@ to_tsquery('simple', ${tsquery})
      AND is_deleted = false
      AND status = 'ACTIVE'
      ${categoryFilter}
      ${priceFilter}
    ORDER BY score DESC, product_id ASC
    LIMIT 24
  `;
}
```

Degraded response:
```json
HTTP 200
X-Search-Degraded: true
X-Search-Backend: postgres-fts
{
  "items": [...],
  "facets": null,
  "totalEstimate": 100,
  "degraded": true,
  "degradedReason": "search_engine_unavailable"
}
```

### 7.3 Rate limiting

| Endpoint | Anon | Auth | Notes |
|---|---|---|---|
| `GET /search` | 60/min | 120/min | Key: `userId` if authenticated, else IP |
| `GET /search/suggest` | 300/min | 300/min | Higher (autocomplete fires often) |
| `GET /search/popular` | 30/min | 30/min | Cacheable, low priority |

**IP identification**: NestJS `req.ip` reads `X-Forwarded-For` when `app.set('trust proxy', true)`. Project already trusts proxy (configured in Phase 1 bootstrap). Verify before deploy.

### 7.4 Query sanitization

```typescript
class SearchQueryDto {
  @IsString() @MaxLength(100)
  @Matches(/^[\p{L}\p{N}\s\-_.,]+$/u)
  q: string;

  @IsString() @MaxLength(500)
  cursor?: string;
}
```

- Never accept raw DSL from user
- Hard cap query length (100 chars)
- Whitelist Unicode letter/digit/space + safe punctuation
- Never expose `script_query`, `wildcard`, `regexp` to user input

### 7.5 Caching (Redis)

```
search:v1:sha256(q + sorted_filters + sort + cursor)   TTL 60s
search:suggest:v1:lowercase(q)                          TTL 300s
search:popular:v1:top20                                 TTL 3600s
```

Hash function: SHA-256 (Node `crypto.createHash('sha256')`), output truncated to first 32 hex chars for key length.

Cache stampede prevention: SETNX lock on miss (key `lock:search:<hash>`, TTL 5s, retry cache after 100ms).

### 7.6 Observability

**Metrics** (expose via `/metrics` endpoint with prom-client; deploy Prometheus/Grafana in Phase 15):
```
search_requests_total{endpoint, status, degraded}
search_results_zero_total
search_cache_hit_total{cache_type}
search_es_errors_total{error_type}
search_sync_events_total{event_type, status}
search_sync_dlq_size
search_latency_seconds{endpoint, backend}        # histogram
search_sync_lag_seconds                           # histogram
```

**Structured logs** (Winston JSON):
```
search.executed { correlationId, userId, query, filtersHash, backend, degraded, resultCount, latencyMs, cacheHit }
search.zero_result
search.fallback_triggered
search.sync.failed
search.dlq.message_added
```

**Kibana** (dev/staging only, NOT production):
- DevTools Console — test query DSL
- Index Management — inspect mapping + alias
- Analyzer tester — verify `vi_analyzer` tokenization
- Discover — debug documents

> Filebeat → ES logs index, production log dashboards, distributed tracing, APM → **Phase 15**.

### 7.7 SearchLog (minimal analytics)

```sql
CREATE TABLE search_log (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NULL,
  session_id    VARCHAR(64) NULL,
  query         VARCHAR(200) NOT NULL,
  filters_hash  VARCHAR(64) NULL,
  result_count  INTEGER NOT NULL,
  clicked_product_id UUID NULL,
  source        VARCHAR(20),
  created_at    TIMESTAMP NOT NULL DEFAULT NOW()
) PARTITION BY RANGE (created_at);

CREATE TABLE search_log_2026_05 PARTITION OF search_log
  FOR VALUES FROM ('2026-05-01') TO ('2026-06-01');

CREATE INDEX idx_search_log_query ON search_log(query, created_at);
CREATE INDEX idx_search_log_zero  ON search_log(created_at) WHERE result_count = 0;
```

Write strategy: fire-and-forget (no block on search response).
Retention: drop partition > 90 days.

---

## 8. Testing strategy

### 8.1 Smoke test scripts (no jest — per project rule)

Location: `backend/scripts/phase11-smoke/`

| Script | Verify |
|---|---|
| `01-index-bootstrap.ts` | Create index from scratch, verify mapping + alias |
| `02-bulk-backfill.ts` | Backfill 1000 products from ProductDetailView → ES, count match |
| `03-sync-event.ts` | Insert product → tail outbox → tail RabbitMQ → poll ES (lag < 5s) |
| `04-search-basic.ts` | `GET /search?q=iphone` → assert results, latency < 200ms |
| `05-search-facets.ts` | Curl with category + price filter → assert facet counts |
| `06-search-vietnamese.ts` | "dien thoai" + "Điện Thoại" both match (verify ICU folding) |
| `07-autocomplete.ts` | `GET /search/suggest?q=iph` → assert products + suggestions |
| `08-typo-fuzzy.ts` | "iphine" matches "iphone" (fuzziness AUTO) |
| `09-circuit-breaker.ts` | Stop ES container → `GET /search` → degraded=true + fallback works |
| `10-rate-limit.ts` | Loop 100 req/min → assert 429 after threshold |
| `11-reindex-zero-downtime.ts` | Trigger reindex → assert search not 0-results during swap |
| `12-dlq-replay.ts` | Force ES 4xx → message → DLQ → admin replay → reprocess |

Each script:
```typescript
console.log(passed ? '✅ PASS' : '❌ FAIL');
process.exit(passed ? 0 : 1);
```

CI gate: `tsc --noEmit` + run all smoke scripts pre-merge.

### 8.2 Frontend E2E manual test scenarios (step-by-step)

**Pre-conditions for all scenarios**:
- Backend running: `pnpm --filter backend start:dev`
- Frontend running: `pnpm --filter frontend dev`
- DB seeded with ≥ 50 products across ≥ 3 categories (iPhone, áo thun, laptop)
- ES + Kibana up: `docker compose up elasticsearch kibana`
- Backfill done: `curl -X POST http://localhost:8000/admin/search/reindex -H 'Authorization: Bearer <admin-token>'`

---

#### Scenario E2E-1: Search bar visibility & basic submit

**Goal**: Verify global search bar present on every page and submit navigates correctly.

| Step | Action | Expected |
|---|---|---|
| 1 | Mở browser, navigate `http://localhost:3000/` | Trang chủ load. Header có search bar ở giữa, placeholder "Tìm sản phẩm..." |
| 2 | Navigate `/products` | Search bar vẫn hiện ở header (sticky), không bị mất |
| 3 | Navigate `/cart` | Search bar vẫn hiện |
| 4 | Scroll xuống trang chủ 500px | Search bar dính sticky ở top (không scroll mất) |
| 5 | Click vào search bar | Input focus, border highlight |
| 6 | Gõ "iphone" + nhấn Enter | URL chuyển sang `/search?q=iphone`. Page load < 1s |
| 7 | Quan sát kết quả | Hiển thị grid 24 product card, mỗi card có thumbnail + name + price + rating |
| 8 | Quan sát Network tab | Request `GET /search?q=iphone` trả 200, response time < 500ms |
| 9 | Check response header | KHÔNG có `X-Search-Degraded` (ES healthy) |

**Pass criteria**: Tất cả 9 step đều OK.

---

#### Scenario E2E-2: Autocomplete dropdown (hybrid products + suggestions)

**Goal**: Verify autocomplete behavior, debounce, abort, dropdown structure.

| Step | Action | Expected |
|---|---|---|
| 1 | Trang chủ `/`. Click search bar | Input focus, KHÔNG hiện dropdown (chưa gõ gì) |
| 2 | Gõ "i" | KHÔNG hiện dropdown (< 2 chars, không trigger) |
| 3 | Gõ "ip" | Sau ~250ms, dropdown hiện ra |
| 4 | Inspect dropdown | Có 2 section: "📦 Sản phẩm" (top 5 products) + "🔍 Tìm kiếm" (top 5 suggestions) |
| 5 | Mỗi product row | Có thumbnail thumbnail 40x40, name (highlight "ip" với `<mark>`), giá format VND |
| 6 | Gõ thêm "h" → "iph" | Dropdown update sau 250ms với list mới |
| 7 | Gõ nhanh "iphone 15 pro max" rồi xoá hết về "iph" | Chỉ 1 request final (debounce work). Network tab: previous requests bị aborted (status: canceled) |
| 8 | Click vào 1 product row trong dropdown | Navigate `/products/<slug>` |
| 9 | Back về `/`, gõ "iph" lại | Dropdown hiện |
| 10 | Click 1 suggestion "iphone 15" | Navigate `/search?q=iphone+15` |
| 11 | Press ESC trong khi dropdown đang mở | Dropdown đóng |
| 12 | Click outside dropdown | Dropdown đóng |
| 13 | Press ↓ Arrow Down | Item đầu tiên highlight |
| 14 | Press ↓ nhiều lần | Cycle qua các item |
| 15 | Press Enter trên 1 item | Navigate đúng item đó |

**Pass criteria**: Debounce work, abort work, keyboard nav work, highlight work.

---

#### Scenario E2E-3: URL state synchronization

**Goal**: Verify filter state persisted in URL (sharable, refreshable, back/forward).

| Step | Action | Expected |
|---|---|---|
| 1 | Navigate `/search?q=iphone` | Page load, không có filter active |
| 2 | Sidebar trái: tick category "Điện thoại" | URL update thành `/search?q=iphone&category=cat_dien_thoai`. Results filter |
| 3 | Sidebar: tick price range "10-50 triệu" | URL update `&minPrice=10000000&maxPrice=50000000`. Results filter |
| 4 | Sidebar: rating 4★+ | URL `&rating=4`. Results filter |
| 5 | Quan sát filter chips bar ở top | Hiển thị 3 chips: "Điện thoại X", "10-50tr X", "4★+ X" |
| 6 | F5 (refresh browser) | Tất cả filter giữ nguyên. Sidebar checkbox + chips bar + results vẫn match |
| 7 | Copy URL, mở tab incognito, paste | Nhìn thấy đúng cùng kết quả (sharable) |
| 8 | Browser back button | URL revert về step 4. Filter rating biến mất |
| 9 | Back nữa | Revert step 3. minPrice/maxPrice biến mất |
| 10 | Forward button | Tiến tới lại |
| 11 | Click X trên chip "Điện thoại" | Category bỏ filter, URL update, sidebar checkbox bỏ tick |
| 12 | Click "Xoá tất cả filter" button trên chips bar | Tất cả filter clear, URL chỉ còn `?q=iphone` |

**Pass criteria**: URL ↔ state synchronization 2-way perfect.

---

#### Scenario E2E-4: Faceted search counts + filters

**Goal**: Verify facet counts cập nhật đúng khi filter active.

| Step | Action | Expected |
|---|---|---|
| 1 | Navigate `/search?q=áo` | Results ~100 items |
| 2 | Sidebar: section "Danh mục" hiển thị | List với count: "Áo Nam (45)", "Áo Nữ (30)", "Áo Trẻ Em (25)" |
| 3 | Tick "Áo Nam" | Results filter còn 45 items |
| 4 | Quan sát section "Danh mục" sau khi filter | "Áo Nam" hiển thị tick + count vẫn đúng. Các category khác có thể hide hoặc grey-out |
| 5 | Section "Giá" | Hiển thị histogram bar chart với 4 range + count mỗi range |
| 6 | Click range "100-300k" | Results filter thêm. Histogram khác range update count |
| 7 | Section "Đánh giá" | Hiển thị 4★+ (X), 3-4★ (Y), 1-3★ (Z) |
| 8 | Click 4★+ | Results filter, count update |
| 9 | Sort dropdown ở top-right results | Đổi sang "Giá thấp → cao" |
| 10 | Quan sát kết quả | Sort đổi đúng. URL `&sort=price_asc` |
| 11 | Đổi sort "Bán chạy" | Sort theo soldCount desc |

**Pass criteria**: Facet counts chính xác, filter combine work, sort work.

---

#### Scenario E2E-5: Infinite scroll cursor pagination

**Goal**: Verify scroll loads more results, cursor pagination work, không duplicate.

| Step | Action | Expected |
|---|---|---|
| 1 | Navigate `/search?q=áo` (>72 results) | Hiển thị 24 results đầu (page 1) |
| 2 | Inspect Network tab → request 1 | `GET /search?q=áo&limit=24`. Response chứa `nextCursor` |
| 3 | Scroll xuống cuối trang | Tự động load thêm 24 results (total 48) |
| 4 | Inspect request 2 | `GET /search?q=áo&limit=24&cursor=<token>`. Response chứa nextCursor mới |
| 5 | Scroll tiếp xuống cuối | Load thêm 24 (total 72) |
| 6 | Quan sát loading skeleton | Skeleton card hiện trong khi loading |
| 7 | Scroll qua hết results | Hiện "Đã hết kết quả" footer. KHÔNG có request thêm |
| 8 | Ctrl+F tìm 1 product ID bất kỳ | Chỉ xuất hiện 1 lần (no duplicate giữa các batch) |
| 9 | Scroll lên đầu | Smooth, không jank |

**Pass criteria**: Cursor pagination correct, no duplicate, smooth scroll, end-state correct.

---

#### Scenario E2E-6: Vietnamese diacritics-insensitive search

**Goal**: Verify ICU folding work cho tiếng Việt có/không dấu.

| Step | Action | Expected |
|---|---|---|
| 1 | Navigate `/`. Gõ "Điện Thoại" + Enter | `/search?q=Điện+Thoại`. Results ~50 items |
| 2 | Navigate `/`. Gõ "dien thoai" (không dấu) + Enter | `/search?q=dien+thoai`. Results CÙNG ~50 items |
| 3 | Gõ "ĐIỆN THOẠI" (uppercase + dấu) | Cùng results |
| 4 | Gõ "Áo Thun" | Results với áo thun |
| 5 | Gõ "ao thun" | Cùng results với step 4 |
| 6 | Highlight `<mark>` trong kết quả | Match đúng chữ user gõ (highlight "ao" nếu gõ "ao", highlight "áo" nếu gõ "áo") |

**Pass criteria**: Cả 6 step trả về cùng tập kết quả (gõ có dấu / không dấu).

---

#### Scenario E2E-7: Did-you-mean (typo fuzzy match)

**Goal**: Verify fuzzy match + suggester work khi user gõ typo.

| Step | Action | Expected |
|---|---|---|
| 1 | Gõ "iphine" (typo "iphone") + Enter | `/search?q=iphine`. Results vẫn ra iphone (fuzzy match) |
| 2 | Phía trên results có banner | "Hiển thị kết quả cho **iphone**. Tìm chính xác '**iphine**' →" |
| 3 | Gõ "samsumg" (typo "samsung") | Cùng pattern, results ra samsung |
| 4 | Gõ "iphonexyzqwerty" (typo nặng, không match được gì) | Empty state hiện |
| 5 | Empty state content | Icon search-off + text "Không tìm thấy 'iphonexyzqwerty'" |
| 6 | Empty state có section | "Tìm kiếm phổ biến" với 8-10 chip suggestions (iphone, áo thun, ...) |
| 7 | Click 1 chip "iphone" | Navigate `/search?q=iphone`, results bình thường |

**Pass criteria**: Fuzzy work cho typo nhẹ, empty state graceful cho typo nặng, popular searches có sẵn.

---

#### Scenario E2E-8: Highlight matched terms

**Goal**: Verify matched query terms được highlight bằng `<mark>` trong product name.

| Step | Action | Expected |
|---|---|---|
| 1 | Gõ "iphone 15" + Enter | Results ra |
| 2 | Inspect 1 product card | Name DOM chứa `<mark>iPhone</mark> <mark>15</mark> Pro Max` |
| 3 | Visual | "iPhone" và "15" có background màu vàng nhạt |
| 4 | Gõ "áo nam" | Results card hiển thị "**Áo Nam** thun" với "Áo Nam" highlight |

**Pass criteria**: Highlight CSS render đúng, không break layout.

---

#### Scenario E2E-9: Empty state & popular searches

**Goal**: Verify khi không có kết quả, hiển thị popular searches.

| Step | Action | Expected |
|---|---|---|
| 1 | Gõ "asdfghjklqwerty" + Enter | Empty state hiển thị |
| 2 | Icon | Icon search-off SVG, 64x64 |
| 3 | Heading | "Không tìm thấy kết quả cho 'asdfghjklqwerty'" |
| 4 | Body | "Hãy thử từ khoá khác hoặc xem các tìm kiếm phổ biến" |
| 5 | Section "Tìm kiếm phổ biến" | 8-10 chip clickable |
| 6 | Click 1 chip | Navigate `/search?q=<chip-text>`, ra kết quả |
| 7 | Section "Danh mục phổ biến" | 6 category card với icon |
| 8 | Click 1 category card | Navigate `/categories/<slug>` |

**Pass criteria**: Empty state UX rõ ràng, có exit path (chip / category).

---

#### Scenario E2E-10: Degraded mode (ES down — Postgres fallback)

**Goal**: Verify graceful degradation khi ES không khả dụng.

**Setup**: Stop ES container:
```bash
docker compose stop elasticsearch
```

| Step | Action | Expected |
|---|---|---|
| 1 | Wait ~30s (circuit breaker sense fails) | — |
| 2 | Navigate `/search?q=iphone` | Page vẫn load với results |
| 3 | Check banner trên cùng page | Hiện banner vàng: "⚠️ Đang sử dụng chế độ tìm kiếm cơ bản. Kết quả có thể ít chính xác." |
| 4 | Inspect Network tab → response header | `X-Search-Degraded: true`, `X-Search-Backend: postgres-fts` |
| 5 | Inspect response body | `degraded: true`, `facets: null` |
| 6 | Sidebar filter | Filter sidebar bị disable/hide (vì facets null) |
| 7 | Sort dropdown | Chỉ hiển thị "Liên quan" + "Giá" (không có "Bán chạy" cần ES) |
| 8 | Quan sát results | Vẫn ra products match, có name + price + thumbnail |
| 9 | KHÔNG có highlight `<mark>` (Postgres FTS không support highlight) | OK |
| 10 | Restart ES: `docker compose start elasticsearch` | Wait ~30s |
| 11 | Refresh page | Banner biến mất, facets quay lại, full UX |

**Pass criteria**: User vẫn search được dù ES down, banner thông báo, restore tự động.

---

#### Scenario E2E-11: Popular searches widget (homepage)

**Goal**: Verify homepage hiển thị popular searches widget.

| Step | Action | Expected |
|---|---|---|
| 1 | Navigate `/` | Section "Tìm kiếm phổ biến" hiển thị (sau hero banner) |
| 2 | Widget có | 8-10 chip với text query + icon search nhỏ |
| 3 | Inspect Network | `GET /search/popular` cached (status 200 from cache or fast) |
| 4 | Click 1 chip | Navigate `/search?q=<query>` |
| 5 | Reload page | Widget hiện ngay lập tức (cache hit) |

**Pass criteria**: Widget hiển thị, click navigate đúng, cache work.

---

#### Scenario E2E-12: Real product create → search visibility

**Goal**: Verify sync pipeline work end-to-end (write → read in ES).

| Step | Action | Expected |
|---|---|---|
| 1 | Login as seller, navigate `/seller/products/new` | Form tạo product |
| 2 | Fill form: name = "Test Product Phase11 ABC123", price, category | Submit |
| 3 | Đợi 5 giây | — |
| 4 | Navigate `/search?q=ABC123` | Result hiển thị "Test Product Phase11 ABC123" |
| 5 | Edit product, đổi tên thành "Updated Product XYZ789" | Save |
| 6 | Đợi 5 giây | — |
| 7 | Navigate `/search?q=ABC123` | Empty state (product cũ tên không còn) |
| 8 | Navigate `/search?q=XYZ789` | Product mới hiển thị |
| 9 | Delete product | — |
| 10 | Đợi 5 giây | — |
| 11 | Navigate `/search?q=XYZ789` | Empty state |

**Pass criteria**: Create/update/delete đều propagate ES trong < 5s.

---

#### Scenario E2E-13: Mobile responsive

**Goal**: Verify mobile UX OK.

**Setup**: Chrome DevTools, switch iPhone 14 viewport (390x844).

| Step | Action | Expected |
|---|---|---|
| 1 | Navigate `/` | Search bar trong header, full-width |
| 2 | Tap search bar | Open dropdown autocomplete (full-screen overlay trên mobile) |
| 3 | Gõ "iphone" | Dropdown product hits xếp dọc |
| 4 | Navigate `/search?q=iphone` | Layout 1 cột (không sidebar) |
| 5 | Có button "Bộ lọc" floating bottom-right hoặc top | Tap → mở Drawer/Sheet bottom |
| 6 | Drawer filter | Category + price + rating + sort tất cả trong drawer |
| 7 | Apply filter từ drawer | Drawer đóng, results filter, chips bar hiện ở top |
| 8 | Scroll xuống | Infinite scroll work |
| 9 | Tap product card | Navigate product detail |
| 10 | Back button | Quay lại search results, scroll position preserved |

**Pass criteria**: Mobile UX không broken, drawer pattern thay sidebar.

---

#### Scenario E2E-14: Rate limit triggered

**Goal**: Verify rate limit khi gọi quá nhiều.

| Step | Action | Expected |
|---|---|---|
| 1 | Logout (anonymous user) | — |
| 2 | Mở DevTools console, paste script: `for(let i=0;i<70;i++) fetch('/api/search?q=test'+i)` | — |
| 3 | Quan sát response | Sau ~60 request, requests bắt đầu trả 429 Too Many Requests |
| 4 | Response body | `{ error: "Rate limit exceeded", retryAfter: 60 }` |
| 5 | Đợi 1 phút, gọi lại 1 request | OK 200 |

**Pass criteria**: Rate limit kích hoạt đúng threshold.

---

### 8.3 Performance targets

| Metric | Target | Method |
|---|---|---|
| `/search` P50 latency | < 100ms | k6 load test 100 RPS |
| `/search` P99 latency | < 500ms | k6 |
| `/search/suggest` P99 | < 150ms | k6 |
| Sync lag P99 (DB→ES) | < 5s | smoke test 03 |
| Index size | < 200 MB / 100k products | `_cat/indices?v` |
| RabbitMQ DLQ steady-state | 0 | metric |

---

## 9. Scope checklist (definition of DONE)

### 9.1 Infrastructure
- [ ] Docker Compose: ES 8 + Kibana
- [ ] ElasticsearchModule wrap `@elastic/elasticsearch`
- [ ] ES health check integrate `/health`
- [ ] Connection pool config
- [ ] ICU plugin pre-installed in Docker image

### 9.2 Index lifecycle
- [ ] Index mapping `products_v1_<date>` với vi_analyzer + edge_ngram
- [ ] Alias `products`
- [ ] `IndexBootstrapService` startup
- [ ] `IndexMigratorService` zero-downtime reindex
- [ ] Admin endpoint `POST /admin/search/reindex`

### 9.3 Sync pipeline
- [ ] OutboxEvent `search.product.upserted` / `deleted`
- [ ] ProductService emit events
- [ ] SearchSyncConsumer + Redis SETNX idempotency
- [ ] DLQ binding + replay endpoint
- [ ] Backfill service

### 9.4 Search API
- [ ] `GET /search` (multi_match + function_score + filters + facets + cursor)
- [ ] `GET /search/suggest` (hybrid)
- [ ] `GET /search/popular`
- [ ] Sort: relevance / soldCount / price / newest / rating
- [ ] Highlight matched terms
- [ ] Did-you-mean (term suggester)
- [ ] `search_after` cursor pagination
- [ ] DTO validation + sanitization

### 9.5 Resilience
- [ ] Circuit breaker (5 fails → OPEN 30s)
- [ ] Postgres FTS fallback (GIN index on tsvector)
- [ ] Cache: results 60s, suggest 5min, popular 1h
- [ ] Cache stampede prevention
- [ ] Rate limit (60/120/300 req/min)

### 9.6 Observability
- [ ] prom-client metrics endpoint
- [ ] Counters/histograms (requests, latency, sync, DLQ, cache)
- [ ] Structured logs
- [ ] Kibana dev tool (NOT production)

### 9.7 Analytics minimal
- [ ] `search_log` table (monthly partition)
- [ ] Fire-and-forget write
- [ ] Daily cron aggregate → `/search/popular`
- [ ] Retention 90 days

### 9.8 Frontend
- [ ] `SearchBar` global sticky header
- [ ] `SearchAutocomplete` hybrid dropdown (debounce 250ms, abort, keyboard nav)
- [ ] `/search` page 2-cột layout
- [ ] `SearchFiltersSidebar` (category tree, price range, rating)
- [ ] `SearchFilterChips` active filters bar
- [ ] `SearchResultCard` highlight terms
- [ ] `SearchEmptyState` did-you-mean + popular queries
- [ ] `SearchSkeleton` loading
- [ ] `useInfiniteSearch` cursor TanStack Query
- [ ] `useSearchUrlState` URL ↔ filter sync
- [ ] `SearchDegradedBanner` when `X-Search-Degraded: true`
- [ ] Mobile drawer filter pattern
- [ ] Homepage popular searches widget

---

## 10. Effort estimate

| Track | Days |
|---|---|
| Infrastructure (ES + Kibana docker + mapping + alias) | 1.0 |
| Sync pipeline (outbox + consumer + DLQ + backfill) | 1.5 |
| Search API (search + suggest + popular + facets) | 2.0 |
| Resilience (circuit breaker + Postgres FTS + cache + rate limit) | 1.5 |
| Frontend (search bar + autocomplete + page + filters + URL state + mobile drawer) | 2.0 |
| Observability (metrics + logs + Kibana) | 0.5 |
| Smoke tests | 0.5 |
| **TOTAL** | **~9 days** focused work |

---

## 11. Architectural decisions summary

| Decision | Choice | Rationale |
|---|---|---|
| Scope | Core + Faceted + Relevance-light + Analytics-minimal | Balance value vs effort, leaves out semantic/synonyms (defer) |
| Sync mechanism | Outbox + RabbitMQ + DLQ | At-least-once + idempotent. Reuse Phase 5.6/7 infra. ADR #6 compliant |
| Vietnamese analyzer | ICU + ASCII folding | Official plugin, covers 80% (diacritics + case). No maintenance risk |
| Failure mode | Circuit Breaker + Postgres FTS fallback | Graceful degradation, search keeps working when ES down |
| FE UX | Shopee-style (global sticky, hybrid autocomplete, URL-driven, infinite scroll) | Proven pattern, mobile-first |
| Index lifecycle | Alias + zero-downtime reindex | Schema evolution without downtime |
| Pagination | `search_after` cursor | Avoid deep pagination OOM |
| Caching | Redis: results 60s, suggest 5min, popular 1h | Stale tolerance high for search |
| Rate limit | 60/120/300 req/min (anon/auth/suggest) | Prevent abuse, allow legit autocomplete bursts |
| Observability | prom-client `/metrics` + Winston JSON + Kibana DevTools | Phase 11 emits, Phase 15 wires up Prometheus/Grafana/Filebeat |
| Analytics | `search_log` partitioned, retention 90 days | Minimal viable, no admin UI yet |
| Testing | Smoke scripts (no jest) + manual E2E checklist (14 scenarios) | Per project rule, focus on integration correctness |

---

## 12. Risks & mitigations

| Risk | Mitigation |
|---|---|
| ES learning curve cho team | Kibana DevTools + thorough smoke tests + this design doc |
| Sync lag perception bad UX | Loading skeleton + clear "may take a few seconds to appear" copy on product creation |
| Postgres FTS fallback slow on large data | GIN index + LIMIT 24, accept degraded quality |
| Circuit breaker thrashing | Sufficient `successThreshold` (2 → CLOSED) prevents flapping |
| DLQ buildup undetected | Slack alert on size > 100 |
| Search injection / DoS | DTO whitelist regex + length cap + no raw DSL exposed |
| Index drift over time | Daily reconciliation cron (Phase 13) — count Postgres vs ES |
| Reindex during heavy traffic | Use bulk API with throttling, schedule low-traffic window |

---

## 13. Dependencies on other phases

| Depends on | Reason |
|---|---|
| Phase 5.6 ✅ | `ProductDetailView` as source of truth for search documents |
| Phase 8.6 ✅ | Frontend infrastructure (search bar lives in same Header component) |
| Phase 10 ✅ | Optional: notify user when search filter saved (defer to Phase 12) |
| Phase 13 (future) | Circuit breaker pattern productionized — Phase 11 preview implementation |
| Phase 15 (future) | Full Prometheus/Grafana stack + Filebeat for logs — Phase 11 emits metrics, Phase 15 consumes |

---

## 14. Open questions for user review

None — all major decisions made during brainstorming.

If reader has questions, comment in this section and re-route to design discussion before kickoff.
