# ADR-016: Expand-Contract — Required for All Schema Changes

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 14
**Scope:** All future migrations (Phase 15+)

## Context

K8s rolling deploy = mixed-version state trong cluster trong vài giây tới vài phút. Mọi non-backward-compatible schema change sẽ crash old pods trong rollout. Cụ thể:

- `RENAME COLUMN` = DROP + ADD → old code SELECT crashes.
- `DROP COLUMN` → old code crashes.
- `SET NOT NULL` (un-backfilled) → old code INSERT fails.
- `CREATE INDEX` (không CONCURRENTLY) → lock entire table.

## Decision

**Mọi schema change phải follow 4-phase Expand-Contract pattern:**

1. **EXPAND**: ADD nullable column / new table / new index CONCURRENTLY
2. **DUAL-WRITE**: Deploy app v2 writes cả old + new
3. **BACKFILL**: Batched UPDATE với SKIP LOCKED
4. **CONTRACT**: Khi 100% pods running new code → DROP old

Enforced qua:

- `backend/scripts/migration/check-safe-migration.sh` pre-commit guard (grep 5 dangerous patterns)
- PR template checklist
- Doc: `docs/architecture/expand-contract-migration.md`

## Trade-offs

- **Speed:** Single rename = 3 deploys spread over days (monitor each phase). Mitigation: chỉ required cho breaking changes; greenfield CREATE TABLE/INDEX không bị affect.
- **Cognitive load:** Devs phải think 4 phases ahead. Mitigation: doc + examples + guard catch mistakes.

## Regret scenario

Nếu never deploy more than 1 replica → discipline unnecessary. Reversibility: relax via single phase change (delete check-safe-migration call from Husky).

## Exceptions

Pre-commit guard có thể skipped trong rare cases:

- Greenfield migration (table mới hoàn toàn — no production data)
- Hotfix critical bug cần immediate apply

Trong cả 2 cases: document trong PR description + tag commit với `[force-migration]`.
