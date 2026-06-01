# ADR-015: Feature Flags — Pub/Sub Invalidation

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 14
**Related:** ADR-014

## Context

L1+L2 cache phải reflect PG truth across mọi instance trong vài giây (kill switch use case). Hai strategies:

- **TTL-only:** Mỗi cache entry expires sau N giây; instances poll/lazy-reload.
- **Push invalidation:** Active broadcast khi write; instances react ngay.

## Options

**A. TTL 5s only:** Đơn giản. Nhược: kill switch propagation lag tới 5s — flash sale oversell trong 5s đó là hàng trăm bad orders.

**B. TTL 60s + Pub/Sub broadcast (CHỌN):** Pub/Sub propagate trong ~50ms (smoke 06 đo được 12ms). TTL acts as safety net cho missed messages (Redis restart, network blip).

**C. Pub/Sub only, no TTL:** Risk permanent stale cache nếu message lost khi instance restart.

## Decision

**Option B.** Pub/Sub channel `feature-flags:invalidate` trên mỗi write. Mỗi instance subscribe, delete L1 entry khi nhận. L2 TTL 60s defense-in-depth.

Subscriber connection riêng (dedicated ioredis client) vì SUBSCRIBE blocks the connection.

## Trade-offs

- **Network overhead:** N instances × M flag writes/min × O(100 bytes) = negligible.
- **Subscriber connection:** Mỗi instance giữ 1 dedicated ioredis subscriber connection. Acceptable.
- **Boot ordering:** Subscriber phải ready trước first write — handled by NestJS `OnModuleInit` order (FeatureFlagsPubSub initialized before FeatureFlagsService).

## Regret scenario

Nếu Pub/Sub thêm operational complexity vượt giá trị kill switch: drop về TTL 30s only. Reversibility: easy.

## Empirical validation

Smoke 06 (`scripts/smoke/phase-14/06-cache-pubsub-invalidation.ts`) measured 12ms max lag for 3 sequential invalidations — well below 200ms threshold.
