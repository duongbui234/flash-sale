---
description: Prisma migrate dev --create-only (sinh file migration, không apply)
argument-hint: <migration_name>
allowed-tools: Bash, Read
---

Mục tiêu: sinh migration mới từ schema drift hiện tại, KHÔNG tự apply.

Bước 1: Chạy `cd backend && npx prisma migrate dev --name $ARGUMENTS --create-only`
Bước 2: Đọc file migration.sql vừa tạo (tìm trong `backend/prisma/migrations/<timestamp>_$ARGUMENTS/`).
Bước 3: Review SQL với user, giải thích từng statement.
Bước 4: DỪNG, chờ user confirm trước khi apply (KHÔNG tự chạy `migrate dev` không flag).
