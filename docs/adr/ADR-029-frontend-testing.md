# ADR-029: Frontend Testing (Vitest + Playwright)

**Date:** 2026-06-05
**Status:** Accepted; implementation pending (Section F)
**Phase:** 17

## Context

Frontend là Next.js 15 + React 19 SPA trong `/frontend` workspace. Cần quyết định test stack cho component/hook unit tests và browser E2E. Backend đã chọn Jest (ADR-026), nhưng frontend là workspace riêng với toolchain khác.

## Options

**A. Jest + jsdom cho frontend:** Cùng tool với backend. Vấn đề: Next.js App Router không được jest hỗ trợ tốt; Server Components không render trong jsdom; Next.js chính thức recommend Vitest.

**B. Vitest + React Testing Library + Playwright (CHỌN):** Vitest chạy nhanh hơn jest với Vite transform; RTL cho component/hook unit; Playwright cho browser E2E real FE↔BE.

**C. Chỉ Playwright, không unit test:** Playwright cover được nhiều nhưng chậm, không phù hợp tight feedback loop khi develop component.

## Decision

**Option B.** Frontend có ESLint config riêng — "no jest" history từ backend (ADR-026 lý do ESLint) không áp dụng. Vitest + RTL là standard stack cho Next.js App Router.

### Scope unit tests (Vitest + RTL)

- Custom hooks: `useFlashSale`, `useCart`, `useAuth`, ...
- Shared components: form validators, date formatters, price formatters
- Zustand stores: selector logic, action side effects
- Không bao gồm: Next.js pages/layouts (quá nhiều provider context; cover bởi Playwright)

### Scope E2E (Playwright)

- Critical user journeys: login → browse flash sale → add to cart → checkout → payment callback
- Auth flows: register, login, refresh token, logout
- Responsive: desktop (1280×800) + mobile (375×667)
- Chạy với real backend (docker-compose full stack hoặc CI service containers)

### Frontend coverage policy

Coverage report-only — không có threshold gate cho frontend. Lý do: UI components thay đổi thường xuyên theo design iteration; strict gate sẽ slow down FE velocity quá nhiều. Mục tiêu coverage là visibility, không enforcement.

### Multi-stage Dockerfile

Frontend Dockerfile dùng `output: 'standalone'` (Next.js) để minimize image size. Build stages:
1. `deps`: install pnpm packages
2. `builder`: `next build`
3. `runner`: standalone output, minimal Alpine image

## Trade-offs

- Hai test stacks (Jest backend, Vitest frontend) — developer cần context switch. Trade-off chấp nhận được vì hai workspace độc lập.
- Playwright E2E cần full stack running — không thể run isolated. CI cần docker-compose hoặc service containers.
- Coverage report-only có nghĩa FE có thể có blind spots lớn. Mitigation: Playwright critical paths đủ để catch regression chính.

## Regret scenario

Nếu Next.js App Router có breaking changes với Vitest → xem xét jest + `@jest-environment-nuxt` hoặc Playwright component testing. Reversibility: medium, test logic reusable.
