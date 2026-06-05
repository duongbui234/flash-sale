# ADR-026: Test Strategy + Coverage Gate (Phase 17)

**Date:** 2026-06-05
**Status:** Accepted / Implemented
**Phase:** 17

## Context

Project có policy "no jest" từ các phase trước vì file `*.spec.ts` kích hoạt `@typescript-eslint/no-unsafe-*` linter errors trên toàn codebase — gây noise lớn. Phase 17 cần một test pyramid đầy đủ (unit → integration → E2E → load) nên policy đó phải được giải quyết gốc rễ thay vì tránh né.

## Options

**A. Tiếp tục không viết jest — chỉ smoke test + tsc:** Không coverage gate, không regression safety net. Không scale được khi codebase lớn.

**B. Jest + `eslint-disable` inline:** Annotate từng file spec. Fragile, phải maintain thủ công, vi phạm "no ignore comments" spirit.

**C. Jest + ESLint override theo glob (CHỌN):** `overrides` block trong ESLint config disable `no-unsafe-*` family và `unbound-method` cho các glob `**/*.spec.ts`, `**/*.int-spec.ts`, `**/*.e2e-spec.ts`, `test/**` — production code giữ nguyên strict rules. Đây là cách chính thức typescript-eslint recommend.

## Decision

**Option C.** Jest viable với ESLint glob override; production code không bị ảnh hưởng.

### Coverage gate (package.json `coverageThreshold`)

| Scope | Statements | Lines | Functions | Branches |
|---|---|---|---|---|
| `payment/**` | 99% | 99% | 100% | 80% |
| `order/**` | 100% | 100% | 100% | 80% |
| `common/guards/**` | 100% | 100% | 100% | 80% |
| `common/decorators/authz*` | 100% | 100% | 100% | 80% |
| Global (honest floors) | 75% | 75% | 65% | 70% |

### Tại sao branch < 100% là structural (không phải bug)

NestJS DI compile với `@Injectable` → TypeScript emit `__metadata("design:paramtypes")` constructor branch artifact cho mỗi injectable class. Branch này không thể reach được bằng test. Đặt floor 100% branch sẽ luôn fail không phải do code thiếu test mà do framework artifact. 80% branch floor phản ánh thực tế trung thực.

### Tại sao payment là 99% statements/lines thay vì 100%

Có 5 defensive `catch { return false }` trong crypto helpers (e.g., HMAC `timingSafeEqual` wrapper). `crypto.timingSafeEqual` không thể throw với fixed-length hash — những catch này là unreachable defensive guard. Xóa chúng làm code nguy hiểm hơn; giữ nguyên thì 100% statements không đạt được. 99% floor là sự đánh đổi trung thực.

### Typed mocks

Sử dụng `jest-mock-extended` (`mockDeep<T>()`) cho tất cả dependency mocks. Đảm bảo mock signature khớp interface thực — breaking interface changes bị catch at compile time.

### Controllers excluded khỏi unit coverage

Controllers không có business logic (chỉ delegate sang service). Coverage cho controllers thực hiện qua E2E (Section D). Unit coverage `collectCoverageFrom` exclude `**/*.controller.ts`.

### Coverage provider

Default babel provider (không cần `@swc/jest` hay ts-jest transform overhead cho unit tests thuần).

### Kết quả

863 unit tests, 50 suites, coverage gate green.

## Trade-offs

- ESLint glob override có nghĩa test files có ít type safety hơn production code. Chấp nhận được vì test assertions thường cần cast `as unknown as T` cho mocks.
- `jest-mock-extended` thêm 1 dev dependency. Trade-off: type safety trên mocks đủ đáng.
- 80% branch floor có thể miss real branch gaps trong future code. Mitigation: review mỗi PR xem branch coverage drop không.

## Regret scenario

Nếu branch artifacts bị fix bởi NestJS/TypeScript trong version mới → raise floor lên 90%/100% dần. Không cần rewrite tests, chỉ update threshold.
