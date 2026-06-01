# ADR-014: Feature Flags — Hybrid PG + Redis

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 14

## Context

Cần runtime feature toggling cho: kill switches (flash sale oversell), canary releases (search v2), role/user gating (loyalty program), A/B testing. Yêu cầu:

- Sub-ms eval latency (10K RPS flash sale)
- Durable across restarts
- Audit trail (compliance)
- Multi-instance consistency (K8s rolling deploy)

## Options

**A. Redis-only:** Tất cả flags lưu trong Redis. Ưu: low latency. Nhược: volatile (Redis maintenance = mất data), không có audit native, phantom flag risk khi network partition.

**B. PostgreSQL-only:** Flags trong PG table. Ưu: durable, audit native qua row history. Nhược: ms-level latency mỗi eval, DB load tăng linearly với traffic.

**C. Hybrid PG truth + Redis cache (CHỌN):** PG canonical store, Redis cache layer với Pub/Sub invalidation. Ưu: durable + low latency + audit. Nhược: 2 systems, cache consistency complexity.

## Decision

**Option C.** PG = source of truth. Redis = L2 cache (60s TTL safety net) + Pub/Sub channel cho cross-instance invalidation. L1 in-memory cache mỗi instance (warmed at boot từ PG) cho sub-μs eval. Audit reuse existing `platform.audit_logs` với `entityType='FeatureFlag'` + `action='feature_flag.{created|updated|deleted}'`.

## Trade-offs

- **Cost:** L1+L2 cache code (~250 LOC) + Pub/Sub wiring. Mitigation: pattern reusable cho domain khác về sau.
- **Consistency:** 60s TTL window giữa PG truth và L2 nếu Pub/Sub drop. Mitigation: explicit invalidate trên mỗi write; TTL chỉ là safety net.
- **Operational:** Redis maintenance vẫn affect (degraded fallback to PG, không phải failure). Mitigation: smoke 08 verify graceful degradation.

## Regret scenario

Nếu volume drops < 10 RPS sustained: L1+L2 over-engineered. Cost revert: delete cache.ts + pubsub.ts, point service trực tiếp repository. Reversibility: easy (< 1 ngày).

## Implementation

- `backend/src/core/feature-flags/feature-flags.repository.ts` — PG access
- `backend/src/core/feature-flags/feature-flags.cache.ts` — 2-tier cache
- `backend/src/core/feature-flags/feature-flags.pubsub.ts` — Redis Pub/Sub
- Prisma model `FeatureFlag` ở `backend/prisma/models/platform/feature_flag.prisma`
