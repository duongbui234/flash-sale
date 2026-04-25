---
description: Quét backend/prisma/migrations/ tìm anti-pattern SQL nguy hiểm trước khi apply
allowed-tools: Bash, Read, Grep
---

Mục tiêu: phát hiện migration có statement SQL nguy hiểm/rủi ro production trước khi apply lên DB lớn.

Bước 1: List tất cả migration files chưa apply (chưa có trong `_prisma_migrations` table).
- Nếu Postgres MCP available: query `SELECT migration_name FROM _prisma_migrations` rồi diff với `ls backend/prisma/migrations/`.
- Fallback: list tất cả files `backend/prisma/migrations/*/migration.sql` và quét hết (user tự xác định cái nào pending).

Bước 2: Quét từng file migration.sql, flag các pattern sau (theo mức độ risk):

**🔴 CRITICAL (phải xác nhận trước khi apply)**:
- `DROP TABLE` (mất data)
- `DROP COLUMN` (mất data)
- `ALTER COLUMN ... DROP NOT NULL` (đổi nullable, có thể cần backfill)
- `TRUNCATE`
- `DELETE FROM` không có WHERE

**🟡 WARNING (review kỹ)**:
- `ADD COLUMN ... NOT NULL` không có `DEFAULT` → fail nếu table đã có rows
- `ALTER COLUMN ... TYPE ...` khi đổi type incompatible (vd text → int)
- `RENAME COLUMN` / `RENAME TABLE` — break code đang chạy nếu deploy sequence sai
- `ADD CONSTRAINT ... NOT VALID` then `VALIDATE CONSTRAINT` — OK nhưng cần check
- `CREATE UNIQUE INDEX` trên table lớn không có `CONCURRENTLY`
- `CREATE INDEX` không `CONCURRENTLY` trên table > 1M rows (ước lượng qua MCP nếu có)

**🟢 INFO (hiển thị thông tin)**:
- Số statement trong file
- Migration name có descriptive không (không phải dạng generic auto-gen)

Bước 3: Output report dạng:

```
Migration: 20260425143012_add_order_index
File: backend/prisma/migrations/20260425143012_add_order_index/migration.sql

🟡 WARNING (line 5): CREATE INDEX without CONCURRENTLY
   → Risk: blocks writes on trading.orders (~150K rows). Consider:
     CREATE INDEX CONCURRENTLY ... (note: cannot run inside transaction)

✅ No CRITICAL issues found
```

Bước 4: Tóm tắt cuối:
- Tổng số migrations scan
- Số CRITICAL / WARNING / INFO
- Khuyến nghị: "Recommended: review WARNING items, then `npx prisma migrate dev`"

Bước 5: KHÔNG tự apply migration (đó là việc của `/migrate` hoặc user chạy thủ công).

Lưu ý:
- Nếu thấy migration đã sửa đổi sau khi apply (mismatch checksum) → flag CRITICAL.
- Nếu file migration rỗng → flag INFO.
- Tiếng Việt có dấu trong report.
