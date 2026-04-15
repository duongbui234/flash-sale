---
description: Chạy seed script (seed.ts) — full seed ~8 phút
allowed-tools: Bash
---

Chạy `cd backend && node --import tsx prisma/seed.ts` ở background (full seed mất ~8 phút, 50k users / 150k orders / 400k order items).
Report task_id. Kiểm tra count bằng `docker exec flashsale_postgres psql -U root -d flashsale -c "SELECT COUNT(*) FROM users;"` sau khi task complete.

NOTE: seed.ts hiện không support flag `--minimal`. Nếu muốn subset data, cần sửa seed.ts hoặc chạy cleanup rồi seed từng module.
