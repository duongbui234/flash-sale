---
description: Start backend + frontend dev servers
allowed-tools: Bash
---

1. Kiểm tra `docker ps` — cần up 3 service: `flashsale_postgres`, `flashsale_redis`, `flashsale_rabbitmq` (theo docker-compose.yml). Nếu thiếu: `docker-compose up -d`.
2. Start backend background: `cd backend && npm run start:dev` (run_in_background=true).
3. Start frontend background: `cd frontend && npm run dev` (run_in_background=true).
4. Báo URLs: backend http://localhost:8000, frontend http://localhost:3000.
