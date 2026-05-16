# Phase 11 — Search & Discovery Smoke Scripts

End-to-end smoke tests cho slice 1-8 của Phase 11 (Elasticsearch + Vietnamese
search + DLQ + zero-downtime reindex + search_log + circuit breaker).

## Pre-requisites

1. Backend chạy: `pnpm start:dev` (port `8000`).
2. Docker stack up: `postgres`, `redis`, `elasticsearch:9200`, `rabbitmq`.
3. Đã seed dữ liệu (`pnpm db:reset` hoặc tương đương) — cần ít nhất 3 sản phẩm có
   chữ "iphone" trong tên + 1 sản phẩm có dấu tiếng Việt.
4. ES alias `products` đã được bootstrap (tự xảy ra khi backend khởi động qua
   `ProductIndexBootstrap`).

## Environment variables

| Var | Bắt buộc cho script | Lấy ở đâu |
|-----|---------------------|------------|
| `ADMIN_TOKEN` | 02, 11, 12 | Login bằng tài khoản ADMIN qua `/api/v1/auth/login` (tài khoản seed: `admin@example.com / Admin@123`) — copy `accessToken` |
| `SELLER_TOKEN` | 03 | Login bằng tài khoản SELLER (seed: `seller1@example.com / Seller@123`) |
| `API_BASE_URL` | tất cả (mặc định `http://localhost:8000/api/v1`) | — |
| `ELASTICSEARCH_NODE` | 01, 02 (mặc định `http://localhost:9200`) | — |

Export trước khi chạy:

```bash
export ADMIN_TOKEN=$(curl -s -X POST http://localhost:8000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"Admin@123"}' | jq -r '.data.accessToken')

export SELLER_TOKEN=$(curl -s -X POST http://localhost:8000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"seller1@example.com","password":"Seller@123"}' | jq -r '.data.accessToken')
```

## Response envelope

Backend wrap mọi response trong `{ success, data, msg }`. Tất cả script tự
unwrap `res.data.data` trước khi assert.

## Scripts (chạy theo thứ tự)

| # | Script | Mô tả | Env cần | Destructive? |
|---|--------|------|---------|--------------|
| 01 | `01-index-bootstrap.ts` | Alias `products` tồn tại + mapping `vi_analyzer` đúng | — | no |
| 02 | `02-bulk-backfill.ts` | Trigger `fullBackfill` reindex, assert ES count ≥ PG count | `ADMIN_TOKEN` | no |
| 03 | `03-sync-event.ts` | Create product → poll search → thấy trong < 10s (CDC lag) | `SELLER_TOKEN` | tạo product mới |
| 04 | `04-search-basic.ts` | `q=iphone` trả ≥ 1 item, latency < 500ms | — | no |
| 05 | `05-search-facets.ts` | Filter price + facets bucket trả về | — | no |
| 06 | `06-search-vietnamese.ts` | "Điện Thoại" vs "dien thoai" overlap ≥ 80% | — | no |
| 07 | `07-autocomplete.ts` | `/search/suggest?q=iph` trả `products` + `suggestions` | — | no |
| 08 | `08-typo-fuzzy.ts` | `q=iphine` match fuzzy hoặc có `didYouMean` | — | no |
| 09 | `09-circuit-breaker.ts` | **MANUAL ONLY** — stop ES, expect degraded fallback | — | dừng/khởi động ES |
| 10 | `10-rate-limit.ts` | 70 reqs song song, expect ≥ 5 × 429 | — | no |
| 11 | `11-reindex-zero-downtime.ts` | **MANUAL ONLY** — poll search trong khi reindex, 0 read về empty | `ADMIN_TOKEN` | reindex toàn bộ |
| 12 | `12-dlq-replay.ts` | Replay DLQ → size về 0 | `ADMIN_TOKEN` | replay DLQ (nếu có) |

## Chạy

```bash
# 1 script
pnpm smoke:phase11:04

# Toàn bộ (skip 09 + 11 destructive)
pnpm smoke:phase11:all
```

`run-all.ts` chạy 01, 02, 03, 04, 05, 06, 07, 08, 10, 12 tuần tự, exit ngay khi
một script fail. Script 09 và 11 phải chạy thủ công vì can thiệp Docker / ES.

## Known limitations

- **Script 10** — endpoint `/search` hiện chưa gắn `@nestjs/throttler` (TODO
  Phase 13). Test sẽ FAIL trong môi trường dev hiện tại — vẫn được giữ trong bộ
  smoke để khi rate-limit được implement có sẵn check.
- **Script 03** dùng schema CreateProductDto thực tế: `name`, `description`,
  `categoryId` (UUID), `attributes[]`, `skus[]`. Cần seed sẵn 1 `categoryId`
  hợp lệ → export `CATEGORY_ID=<uuid>` trước khi chạy (mặc định: lấy category
  đầu tiên từ DB qua Prisma).
