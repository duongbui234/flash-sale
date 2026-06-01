# Migration scripts

## `check-safe-migration.sh`

Pre-commit guard. Grep-scans `backend/prisma/migrations/**/*.sql` cho 5 dangerous patterns. Exit 1 nếu found.

### Usage

```bash
bash backend/scripts/migration/check-safe-migration.sh
# Hoặc từ bất kỳ đâu:
bash $(git rev-parse --show-toplevel)/backend/scripts/migration/check-safe-migration.sh
```

### What it catches

- `RENAME COLUMN`
- `DROP COLUMN`
- `SET NOT NULL`
- `CREATE INDEX` (không CONCURRENTLY)
- `ALTER COLUMN ... TYPE`

Xem [`docs/architecture/expand-contract-migration.md`](../../../docs/architecture/expand-contract-migration.md) cho safe alternatives.

### Wired vào Husky

`.husky/pre-commit` tự động chạy. Skip với `git commit --no-verify` (KHÔNG khuyến nghị).

### Override khi cần thiết

Trong rare case (greenfield CREATE TABLE + index — production data không tồn tại):

1. Document trong PR description tại sao safe
2. Skip pre-commit với `--no-verify` (chỉ 1 lần)
3. Add `-- @safe: greenfield` comment trên line vi phạm để dễ grep audit về sau

### Audit existing migrations

```bash
bash backend/scripts/migration/check-safe-migration.sh > /tmp/migration-audit.txt
```

Document findings. Nếu có legacy violations (e.g., CREATE INDEX không CONCURRENTLY trong early migrations), note trong audit log nhưng không cần fix — chỉ new migrations bị enforce.
