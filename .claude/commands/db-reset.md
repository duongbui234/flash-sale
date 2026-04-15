---
description: Reset DB + re-seed (DESTRUCTIVE — yêu cầu xác nhận)
allowed-tools: Bash
---

CẢNH BÁO: Lệnh này XÓA TOÀN BỘ DATA trong DB `flashsale` (local).
Yêu cầu user gõ 'xác nhận reset' trong chat trước khi tiếp tục.

Sau khi user xác nhận:
1. `cd backend && PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION=yes npx prisma migrate reset --force`
2. Nếu seed KHÔNG auto-run (check output), chạy thủ công: `node --import tsx prisma/seed.ts` (background).
3. Verify: `docker exec flashsale_postgres psql -U root -d flashsale -c "SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM shops) AS shops;"`.
