# syntax=docker/dockerfile:1.7
# Phase 14 — Multi-stage build for production deploy.
# Stages: deps (cache-friendly install) → build (compile + Prisma) → runtime (lean, non-root, tini PID 1).

# ── Stage 1: deps ──
FROM node:20-alpine AS deps
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@latest --activate
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY backend/package.json ./backend/
COPY packages/ ./packages/
RUN pnpm install --frozen-lockfile

# ── Stage 2: build ──
FROM deps AS build
COPY backend/ ./backend/
WORKDIR /app/backend
RUN pnpm prisma generate && pnpm build

# ── Stage 3: runtime ──
FROM node:20-alpine AS runtime
RUN apk add --no-cache tini && \
    addgroup -g 1001 nodejs && \
    adduser -D -u 1001 -G nodejs nestjs
WORKDIR /app
COPY --from=build --chown=nestjs:nodejs /app/backend/dist ./dist
COPY --from=build --chown=nestjs:nodejs /app/backend/node_modules ./node_modules
COPY --from=build --chown=nestjs:nodejs /app/backend/package.json ./
COPY --from=build --chown=nestjs:nodejs /app/backend/prisma ./prisma
USER nestjs
EXPOSE 3000
# tini forwards SIGTERM properly so Phase 13 ShutdownService can run.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
