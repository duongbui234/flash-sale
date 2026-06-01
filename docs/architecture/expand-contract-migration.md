# Expand-Contract Migration Pattern

**Required reading** trước khi viết bất kỳ Prisma migration nào trong Phase 15+. Reference: [ADR-016](../adr/ADR-016-expand-contract-required.md).

## Vấn đề

Kubernetes rolling deploy = cluster có **mixed versions** chạy đồng thời trong vài giây tới vài phút:

```
T=0:  3 pod (v1) đọc column `fullname`
T=15: pod-0 restart sang v2 (đọc `display_name`)
      pod-1, pod-2 vẫn v1 (đọc `fullname`)
T=30: pod-1 restart sang v2
      pod-2 vẫn v1
T=45: pod-2 restart sang v2
```

Nếu migration trong v1→v2 transition làm RENAME `fullname` → `display_name`: từ T=15 trở đi, pod-1 + pod-2 (vẫn v1) SELECT `fullname` → **crash 502**. Đây là rủi ro hàng đầu của rolling deploy.

## 4-phase pattern

```
┌────────────┐  ┌──────────────┐  ┌──────────┐  ┌─────────────┐
│ 1. EXPAND  │→ │ 2. DUAL-WRITE│→ │3.BACKFILL│→ │ 4. CONTRACT │
└────────────┘  └──────────────┘  └──────────┘  └─────────────┘
ADD nullable    App v2: write     UPDATE        Wait 100% v2 →
column / table  cả old + new      old rows      DROP old col
(migration 1)   (deploy)          (migration 2) (migration 3)
```

**Mỗi phase phải backward-compatible** với phase trước. Nếu cần rollback (v3 phát hiện bug): pause tại v2, không mất data.

## Example A — Rename column

Goal: `users.fullname` → `users.display_name`.

### Migration 1 — EXPAND

```sql
-- Add new column, nullable (old code không biết đến → để NULL OK)
ALTER TABLE users ADD COLUMN display_name VARCHAR(255);
```

Deploy app v2 đồng thời.

### App v2 — DUAL-WRITE

```typescript
async create(data: CreateUserDto) {
    return this.prisma.user.create({
        data: {
            fullname: data.displayName,      // old (backward compat)
            display_name: data.displayName,  // new
        },
    });
}

async get(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    return { displayName: user.display_name ?? user.fullname };  // prefer new, fallback old
}
```

### Migration 2 — BACKFILL

Bảng lớn → batched với `SKIP LOCKED`:

```sql
DO $$
DECLARE
  batch_size INT := 1000;
  affected INT;
BEGIN
  LOOP
    UPDATE users SET display_name = fullname
    WHERE id IN (
      SELECT id FROM users
      WHERE display_name IS NULL
      LIMIT batch_size
      FOR UPDATE SKIP LOCKED
    );
    GET DIAGNOSTICS affected = ROW_COUNT;
    EXIT WHEN affected = 0;
    PERFORM pg_sleep(0.1);  -- giảm lock contention
  END LOOP;
END $$;
```

Verify: `SELECT COUNT(*) FROM users WHERE display_name IS NULL` → 0.

### App v3 — SWITCH (read/write chỉ new column)

Deploy, monitor 24h.

### Migration 3 — CONTRACT

Chỉ chạy khi 100% pods chạy v3:

```sql
ALTER TABLE users ALTER COLUMN display_name SET NOT NULL;
ALTER TABLE users DROP COLUMN fullname;
```

## Example B — Add NOT NULL column

Thay vì:
```sql
ALTER TABLE products ADD COLUMN sku VARCHAR(64) NOT NULL;  -- fail nếu có rows
```

Làm:
```sql
-- Phase 1: EXPAND
ALTER TABLE products ADD COLUMN sku VARCHAR(64);

-- Phase 2: app v2 writes sku, dual-handle reads (sku ?? fallback)

-- Phase 3: BACKFILL
UPDATE products SET sku = id::text WHERE sku IS NULL;

-- Phase 4: CONTRACT
ALTER TABLE products ALTER COLUMN sku SET NOT NULL;
```

## Example C — Split column

`addresses.full_address` → `street + city + postal_code`.

Cùng 4-phase, parse logic lives in app v2.

## Example D — Change column type

`orders.status` từ VARCHAR sang ENUM:

```sql
-- Phase 1: EXPAND
ALTER TABLE orders ADD COLUMN status_v2 order_status_enum;

-- Phase 2: dual-write (cast in app)

-- Phase 3: BACKFILL
UPDATE orders SET status_v2 = status::order_status_enum WHERE status_v2 IS NULL;

-- Phase 4: CONTRACT
ALTER TABLE orders DROP COLUMN status;
ALTER TABLE orders RENAME COLUMN status_v2 TO status;  -- safe NOW (only one version reads new)
```

## Forbidden operations table

| Operation | Why dangerous | Safe alternative |
|---|---|---|
| `RENAME COLUMN` | = DROP + ADD, old code crash | Expand-Contract 4 phases |
| `DROP COLUMN` | Old code SELECT → crash | Wait 100% new code → DROP |
| `SET NOT NULL` (un-backfilled) | Old code INSERT fail | Backfill → verify → SET |
| `CREATE INDEX` (no CONCURRENTLY) | Lock entire table | `CREATE INDEX CONCURRENTLY` |
| `ALTER COLUMN TYPE` (incompatible) | Lock-rewrite | Add new col + backfill + contract |

## PgBouncer compatibility (Phase 13)

PgBouncer transaction mode KHÔNG hỗ trợ:

- `LISTEN`/`NOTIFY` (cross-tx state)
- `CREATE INDEX CONCURRENTLY` (cannot run trong transaction)
- Some prepared statements (đã handled với `pgbouncer=true` query param)

Solution: dùng `DIRECT_URL` (port 5432, session mode) cho migration. Project đã wire: `prisma.config.ts` consumes `DIRECT_URL`. Trong migration SQL, các CONCURRENTLY operations sẽ chạy qua direct connection — không cần thay đổi gì thêm. Nhưng cẩn thận:

- Prisma migration mặc định wrap mỗi `.sql` file trong `BEGIN`/`COMMIT` block. `CREATE INDEX CONCURRENTLY` không tương thích.
- Workaround: tách CONCURRENTLY thành migration riêng, đặt comment `-- prisma+no-transaction` đầu file để Prisma không wrap. Verify với `pnpm prisma migrate dev --create-only` rồi inspect output.

## Per-migration checklist (PR template)

Trước khi mở PR có migration:

- [ ] Reversible? Rollback SQL viết sẵn bên dưới.
- [ ] Bảng > 10K rows? Backfill batched với `SKIP LOCKED`.
- [ ] CONCURRENTLY index? Migration riêng, no transaction wrapper.
- [ ] Backward-compat verified? Old code path passes smoke.
- [ ] `bash backend/scripts/migration/check-safe-migration.sh` exits 0 (hoặc justified exception trong PR).

## Real-world flow ví dụ

```
Day 1 morning:  Deploy Migration 1 (EXPAND) — pure additive
Day 1 afternoon: Deploy App v2 (DUAL-WRITE) — rolling
Day 1 evening:  Run Migration 2 (BACKFILL) — batched
Day 2:          Monitor; verify NULL count = 0
Day 3 morning:  Deploy App v3 (READ-ONLY-NEW)
Day 3-7:        Monitor; ready to rollback to v2 if bug
Day 8 morning:  Deploy Migration 3 (CONTRACT) — DROP old
```

Total: 1 week cho một single column rename in production. Slow by design — safety > speed.

## References

- [ADR-016](../adr/ADR-016-expand-contract-required.md) — Expand-Contract required
- `backend/scripts/migration/check-safe-migration.sh` — Pre-commit guard
- Phase 14 spec § 4 — `docs/superpowers/specs/2026-05-28-phase-14-feature-flags-and-k8s-deploy-design.md`
