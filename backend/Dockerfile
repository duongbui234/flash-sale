# syntax=docker/dockerfile:1.7
# Phase 14 — Multi-stage build for production deploy.
# Stages: deps (cache-friendly install) → build (compile + Prisma) → runtime (lean, non-root, tini PID 1).

# ── Stage 1: deps ──
FROM node:24-alpine AS deps
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.1.2 --activate
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY patches/ ./patches/
COPY backend/package.json ./backend/
COPY backend/prisma.config.ts ./backend/
COPY backend/prisma/ ./backend/prisma/
COPY packages/ ./packages/
RUN pnpm install --frozen-lockfile

# ── Stage 2: build ──
FROM deps AS build
COPY backend/ ./backend/
RUN pnpm build:shared
WORKDIR /app/backend
RUN pnpm prisma generate && pnpm build
WORKDIR /app
RUN pnpm --filter backend deploy --legacy --prod /out
RUN cp /out/node_modules/.pnpm/lock.yaml /out/pnpm-lock.yaml && \
    cd /out && pnpm audit --prod --audit-level=high

# ── Stage 3: runtime ──
FROM node:24-alpine AS runtime
RUN apk add --no-cache tini && \
    addgroup -g 1001 nodejs && \
    adduser -D -u 1001 -G nodejs nestjs
WORKDIR /app
COPY --from=build --chown=nestjs:nodejs /app/backend/dist ./dist
COPY --from=build --chown=nestjs:nodejs /out/node_modules ./node_modules
COPY --from=build --chown=nestjs:nodejs /app/backend/package.json ./
COPY --from=build --chown=nestjs:nodejs /app/backend/prisma ./prisma
RUN mkdir -p /app/logs && chown nestjs:nodejs /app/logs
USER nestjs
EXPOSE 3000
# tini forwards SIGTERM properly so Phase 13 ShutdownService can run.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
