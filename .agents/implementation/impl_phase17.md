# Phase 17: Testing & Load Test — Comprehensive Testing Strategy

> **DEP:** Phase 0–16 (tất cả core features DONE)
> **Stage:** 2 — Production Hardening
> **Stack:** NestJS, Jest, Supertest, k6, Testcontainers, GitHub Actions
> **Patterns:** Test Pyramid, Arrange-Act-Assert, Test Isolation, Deterministic Fixtures

---

## Tại sao Phase này quan trọng

Trước khi deploy production, hệ thống Flash Sale **BẮT BUỘC** phải đạt mức tin cậy cao thông qua
testing tự động. Không có testing = đánh bạc với tiền thật của users.

Các rủi ro cụ thể nếu bỏ qua testing:

1. **Oversell trong Flash Sale** — 100 sản phẩm nhưng bán 150 đơn → thiệt hại tài chính, mất uy tín
2. **Payment bug** — trừ tiền nhưng không tạo order, hoặc tạo order nhưng không trừ tiền
3. **Race condition** — 2 users cùng checkout 1 sản phẩm cuối cùng → cả 2 đều thành công
4. **Regression** — fix bug A nhưng vô tình gây bug B ở module khác
5. **Performance cliff** — hệ thống chạy tốt với 100 users nhưng sập với 1000 users

**Mục tiêu cụ thể:**

| Metric | Target | Lý do |
|--------|--------|-------|
| Unit test coverage (business logic) | ≥ 80% | Đảm bảo logic nghiệp vụ đúng |
| Coverage cho Payment/Order | 100% | Zero tolerance cho lỗi tiền bạc |
| Coverage cho Guards/Auth | 100% | Zero tolerance cho lỗi bảo mật |
| Integration tests pass rate | 100% | DB + Redis phải hoạt động đúng cùng nhau |
| E2E critical flows | 5 flows chính | Toàn bộ user journey phải hoạt động |
| Load test: Flash Sale 10k CCU | Zero oversell | Yêu cầu nghiệp vụ cứng |
| P95 latency | < 500ms | User experience chấp nhận được |
| CI pipeline thời gian | < 15 phút | Developer feedback loop nhanh |

---

## Trạng thái hiện tại

| Item | Status | Ghi chú |
|------|--------|---------|
| 17.1 Testing Strategy & Pyramid | NOT STARTED | Tài liệu chiến lược |
| 17.2 Unit Tests (Jest) | NOT STARTED | Pure functions, services |
| 17.3 Integration Tests | NOT STARTED | Module-level với real DB |
| 17.4 E2E Tests (Supertest) | NOT STARTED | Full user flows |
| 17.5 Load Test (k6) | NOT STARTED | 10k concurrent users |
| 17.6 CI/CD Pipeline (GitHub Actions) | NOT STARTED | Automated pipeline |
| 17.7 Test Data Management | NOT STARTED | Seeders, fixtures |

---

## 17.1: Testing Strategy & Test Pyramid

### WHY — Tại sao cần chiến lược test rõ ràng

Không có chiến lược → test lung tung → CI chậm → dev tắt CI → bug lọt production.

**Test Pyramid** (Martin Fowler, 2012) là mô hình phân bổ test hợp lý nhất:

```
        /  E2E  \          5-10%   (chậm, đắt, brittle)
       /----------\
      / Integration \      20-30%  (vừa phải, cần infra)
     /----------------\
    /    Unit Tests     \  60-70%  (nhanh, rẻ, ổn định)
   /--------------------\
```

**Anti-pattern: Ice Cream Cone (ngược pyramid)**

```
   /--------------------\
    \    E2E Tests     /   60-70%  ← RẤT SAI!
     \----------------/
      \ Integration /      20-30%
       \----------/
        \  Unit  /         5-10%   ← thiếu unit test
```

Hậu quả của Ice Cream Cone:
- CI chạy 45–60 phút thay vì 10 phút
- Test flaky liên tục (E2E phụ thuộc network, timing, state)
- Debug cực khó: E2E fail nhưng không biết bug ở đâu
- Developer ghét chạy test → bỏ qua → bug vào production

### Phân loại test cho Flash Sale project

| Loại test | Scope | Infra cần | Thời gian chạy | Tần suất |
|-----------|-------|-----------|-----------------|----------|
| Unit | 1 function/class | Không | < 1ms/test | Mỗi lần save |
| Integration | 1 module | DB + Redis | 10-100ms/test | Trước commit |
| E2E | Full flow | Full stack | 1-10s/test | Trên CI |
| Load | Hệ thống | Full stack + k6 | 1-5 phút | Pre-release |

### Quy tắc vàng

1. **Test phải deterministic** — chạy 100 lần cho cùng kết quả. Random data dùng seed cố định.
2. **Test phải isolated** — test A không ảnh hưởng test B. Mỗi test tự setup/teardown.
3. **Test phải nhanh** — unit test < 1ms, integration test < 100ms. Quá chậm = không ai chạy.
4. **Test phải đọc được** — tên test diễn tả behavior, không phải implementation.
5. **Arrange-Act-Assert (AAA)** — mỗi test có 3 phần rõ ràng: chuẩn bị, thực thi, kiểm tra.

### Cấu trúc thư mục

```
backend/
├── jest.config.ts              # Main config (unit tests)
├── jest-e2e.config.ts          # E2E config
├── src/
│   └── modules/
│       ├── auth/
│       │   ├── auth.service.ts
│       │   └── __tests__/             # Unit tests cạnh source
│       │       ├── auth.service.spec.ts
│       │       └── auth.guard.spec.ts
│       ├── order/
│       │   ├── order.service.ts
│       │   └── __tests__/
│       │       ├── order.service.spec.ts
│       │       └── order-state-machine.spec.ts
│       └── payment/
│           └── __tests__/
│               └── payment.service.spec.ts
├── test/
│   ├── setup.ts                       # Global test setup
│   ├── teardown.ts                    # Global teardown
│   ├── test-utils.ts                  # Shared utilities
│   ├── integration/
│   │   ├── auth.integration.spec.ts
│   │   ├── order.integration.spec.ts
│   │   ├── flash-sale.integration.spec.ts
│   │   └── payment.integration.spec.ts
│   ├── e2e/
│   │   ├── buyer-flow.e2e-spec.ts
│   │   ├── seller-flow.e2e-spec.ts
│   │   ├── flash-sale.e2e-spec.ts
│   │   ├── refund-flow.e2e-spec.ts
│   │   └── voucher-flow.e2e-spec.ts
│   └── fixtures/
│       ├── users.fixture.ts
│       ├── products.fixture.ts
│       ├── orders.fixture.ts
│       └── flash-sale.fixture.ts
k6/
├── flash-sale.js                      # Flash sale load test
├── checkout.js                        # Normal checkout load test
├── listing.js                         # Product listing load test
├── search.js                          # Search load test
└── helpers/
    ├── auth.js                        # Login helper
    └── config.js                      # Base URL, thresholds
.github/
└── workflows/
    ├── ci.yml                         # Pull request CI
    └── deploy.yml                     # Deploy pipeline
docker-compose.test.yml               # Test infrastructure
```

---

## 17.2: Unit Tests (Jest)

### WHY — Tại sao unit test chiếm 60-70%

Unit test kiểm tra **một đơn vị logic** (function, method, class) trong cô lập hoàn toàn.
Mọi dependency bên ngoài đều được mock. Ưu điểm:

- **Cực nhanh**: 1000+ tests chạy trong 2-3 giây
- **Dễ debug**: test fail → biết chính xác function nào lỗi
- **Ổn định**: không phụ thuộc DB, network, thời gian → zero flakiness
- **Forced good design**: code khó test = code thiết kế tệ

### 17.2.1 Jest Configuration

#### File: `backend/jest.config.ts`

```ts
import type { Config } from 'jest';

const config: Config = {
  // Use ts-jest preset for TypeScript support
  preset: 'ts-jest',
  testEnvironment: 'node',

  // Root directory for test discovery
  rootDir: '.',

  // Only match unit test files (co-located with source)
  testMatch: ['<rootDir>/src/**/__tests__/**/*.spec.ts'],

  // Module path aliases (match tsconfig paths)
  moduleNameMapper: {
    '^@app/(.*)$': '<rootDir>/src/$1',
    '^@common/(.*)$': '<rootDir>/src/common/$1',
    '^@modules/(.*)$': '<rootDir>/src/modules/$1',
    '^@config/(.*)$': '<rootDir>/src/config/$1',
    '^@prisma/(.*)$': '<rootDir>/src/prisma/$1',
  },

  // Transform TypeScript files
  transform: {
    '^.+\\.ts$': ['ts-jest', {
      tsconfig: 'tsconfig.json',
      // Disable type checking in tests for speed
      diagnostics: false,
    }],
  },

  // Coverage configuration
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.module.ts',        // NestJS modules are wiring, not logic
    '!src/**/*.dto.ts',            // DTOs are validation schemas
    '!src/**/*.entity.ts',         // Entities are type definitions
    '!src/**/*.interface.ts',      // Interfaces have no runtime code
    '!src/**/*.constants.ts',      // Constants are static values
    '!src/main.ts',                // Bootstrap file
    '!src/**/__tests__/**',        // Test files themselves
    '!src/**/index.ts',            // Re-export barrels
  ],

  // Coverage thresholds — FAIL CI if not met
  coverageThreshold: {
    global: {
      branches: 75,
      functions: 80,
      lines: 80,
      statements: 80,
    },
    // Payment: ZERO tolerance — 100% required
    './src/modules/payment/': {
      branches: 100,
      functions: 100,
      lines: 100,
      statements: 100,
    },
    // Order: ZERO tolerance — 100% required
    './src/modules/order/': {
      branches: 100,
      functions: 100,
      lines: 100,
      statements: 100,
    },
    // Auth: security critical — 100% required
    './src/modules/auth/': {
      branches: 100,
      functions: 100,
      lines: 100,
      statements: 100,
    },
    // Guards: security critical — 100% required
    './src/common/guards/': {
      branches: 100,
      functions: 100,
      lines: 100,
      statements: 100,
    },
  },

  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov', 'json-summary'],

  // Clear mocks between tests
  clearMocks: true,
  restoreMocks: true,

  // Setup files
  setupFilesAfterSetup: ['<rootDir>/test/jest-setup.ts'],

  // Timeout for individual tests (unit tests should be fast)
  testTimeout: 5000,

  // Verbose output on CI, minimal locally
  verbose: !!process.env.CI,
};

export default config;
```

#### File: `backend/test/jest-setup.ts`

```ts
// Suppress console.log in tests unless DEBUG mode
if (!process.env.DEBUG) {
  jest.spyOn(console, 'log').mockImplementation();
  jest.spyOn(console, 'debug').mockImplementation();
}

// Custom matchers
expect.extend({
  // Assert that a promise resolves within a time limit
  async toResolveWithin(received: Promise<unknown>, ms: number) {
    const start = Date.now();
    try {
      await received;
      const duration = Date.now() - start;
      const pass = duration <= ms;
      return {
        pass,
        message: () =>
          `Expected promise to resolve within ${ms}ms, but took ${duration}ms`,
      };
    } catch (error) {
      return {
        pass: false,
        message: () => `Expected promise to resolve, but it rejected`,
      };
    }
  },
});
```

### 17.2.2 Test Pattern: Pure Functions

Pure functions (không có side effects) là dạng **dễ test nhất**. Không cần mock gì cả.

#### Ví dụ 1: OrderStateMachine

Đây là state machine quản lý trạng thái đơn hàng. Mỗi transition phải tuân thủ luật nghiệp vụ.

```ts
// src/modules/order/__tests__/order-state-machine.spec.ts

import { canTransition, OrderStatus } from '../order-state-machine';

describe('OrderStateMachine', () => {
  describe('canTransition', () => {
    // Table-driven tests: input → expected output
    // Dễ thêm case mới, dễ thấy toàn bộ transition rules
    it.each([
      // From PENDING
      ['PENDING', 'PAID', true],
      ['PENDING', 'CANCELLED', true],
      ['PENDING', 'SHIPPED', false],         // cannot skip PAID
      ['PENDING', 'DELIVERED', false],
      ['PENDING', 'COMPLETED', false],
      ['PENDING', 'REFUNDED', false],

      // From PAID
      ['PAID', 'SHIPPED', true],
      ['PAID', 'CANCELLED', true],           // refund before ship
      ['PAID', 'PENDING', false],            // cannot go back
      ['PAID', 'DELIVERED', false],

      // From SHIPPED
      ['SHIPPED', 'DELIVERED', true],
      ['SHIPPED', 'CANCELLED', false],       // too late to cancel
      ['SHIPPED', 'PENDING', false],

      // From DELIVERED
      ['DELIVERED', 'COMPLETED', true],
      ['DELIVERED', 'REFUND_REQUESTED', true],
      ['DELIVERED', 'PENDING', false],
      ['DELIVERED', 'CANCELLED', false],

      // From COMPLETED (terminal state)
      ['COMPLETED', 'PENDING', false],
      ['COMPLETED', 'CANCELLED', false],
      ['COMPLETED', 'REFUNDED', false],

      // From CANCELLED (terminal state)
      ['CANCELLED', 'PENDING', false],
      ['CANCELLED', 'PAID', false],

      // From REFUND_REQUESTED
      ['REFUND_REQUESTED', 'REFUNDED', true],
      ['REFUND_REQUESTED', 'DELIVERED', true],  // refund rejected
    ] as [string, string, boolean][])(
      'canTransition(%s → %s) = %s',
      (from, to, expected) => {
        expect(canTransition(from as OrderStatus, to as OrderStatus)).toBe(expected);
      },
    );
  });

  describe('edge cases', () => {
    it('rejects invalid status values', () => {
      expect(() => canTransition('INVALID' as OrderStatus, 'PAID' as OrderStatus))
        .toThrow('Invalid order status: INVALID');
    });

    it('same state transition is always false', () => {
      const allStatuses: OrderStatus[] = [
        'PENDING', 'PAID', 'SHIPPED', 'DELIVERED',
        'COMPLETED', 'CANCELLED', 'REFUND_REQUESTED', 'REFUNDED',
      ];
      for (const status of allStatuses) {
        expect(canTransition(status, status)).toBe(false);
      }
    });
  });
});
```

#### Ví dụ 2: DiscountCalculator

```ts
// src/modules/voucher/__tests__/discount-calculator.spec.ts

import { calculateDiscount, DiscountType } from '../discount-calculator';

describe('DiscountCalculator', () => {
  describe('PERCENTAGE discount', () => {
    it('applies percentage correctly', () => {
      const result = calculateDiscount({
        type: DiscountType.PERCENTAGE,
        value: 20,
        orderAmount: 100_000,
      });
      expect(result).toBe(20_000);
    });

    it('caps at maxDiscount when set', () => {
      const result = calculateDiscount({
        type: DiscountType.PERCENTAGE,
        value: 50,
        orderAmount: 1_000_000,
        maxDiscount: 100_000,
      });
      // 50% of 1M = 500k, but capped at 100k
      expect(result).toBe(100_000);
    });

    it('handles 0% discount', () => {
      const result = calculateDiscount({
        type: DiscountType.PERCENTAGE,
        value: 0,
        orderAmount: 100_000,
      });
      expect(result).toBe(0);
    });

    it('handles 100% discount (capped by maxDiscount)', () => {
      const result = calculateDiscount({
        type: DiscountType.PERCENTAGE,
        value: 100,
        orderAmount: 500_000,
        maxDiscount: 200_000,
      });
      expect(result).toBe(200_000);
    });
  });

  describe('FIXED_AMOUNT discount', () => {
    it('applies fixed amount', () => {
      const result = calculateDiscount({
        type: DiscountType.FIXED_AMOUNT,
        value: 50_000,
        orderAmount: 200_000,
      });
      expect(result).toBe(50_000);
    });

    it('does not exceed order amount', () => {
      const result = calculateDiscount({
        type: DiscountType.FIXED_AMOUNT,
        value: 500_000,
        orderAmount: 200_000,
      });
      // Discount cannot make total negative
      expect(result).toBe(200_000);
    });
  });

  describe('minimum order validation', () => {
    it('returns 0 when order below minOrderAmount', () => {
      const result = calculateDiscount({
        type: DiscountType.PERCENTAGE,
        value: 20,
        orderAmount: 50_000,
        minOrderAmount: 100_000,
      });
      expect(result).toBe(0);
    });

    it('applies discount when order meets minOrderAmount', () => {
      const result = calculateDiscount({
        type: DiscountType.PERCENTAGE,
        value: 20,
        orderAmount: 100_000,
        minOrderAmount: 100_000,
      });
      expect(result).toBe(20_000);
    });
  });

  describe('input validation', () => {
    it('throws on negative discount value', () => {
      expect(() => calculateDiscount({
        type: DiscountType.PERCENTAGE,
        value: -10,
        orderAmount: 100_000,
      })).toThrow('Discount value must be non-negative');
    });

    it('throws on percentage > 100', () => {
      expect(() => calculateDiscount({
        type: DiscountType.PERCENTAGE,
        value: 150,
        orderAmount: 100_000,
      })).toThrow('Percentage discount cannot exceed 100');
    });

    it('throws on negative order amount', () => {
      expect(() => calculateDiscount({
        type: DiscountType.FIXED_AMOUNT,
        value: 50_000,
        orderAmount: -100,
      })).toThrow('Order amount must be positive');
    });
  });
});
```

### 17.2.3 Test Pattern: Service với Mocked Dependencies

Khi test service, cần mock tất cả dependency (DB, Redis, external services) để giữ test nhanh
và ổn định. Sử dụng `jest-mock-extended` cho type-safe mocks.

#### Cài đặt dependencies cho testing

```bash
npm install -D jest-mock-extended @golevelup/ts-jest
```

- `jest-mock-extended`: Tạo mock object giữ đúng TypeScript type
- `@golevelup/ts-jest`: Helper `createMock<T>()` cho NestJS providers

#### Ví dụ: AuthService

```ts
// src/modules/auth/__tests__/auth.service.spec.ts

import { Test } from '@nestjs/testing';
import { UnauthorizedException, ConflictException } from '@nestjs/common';
import { DeepMockProxy, mockDeep } from 'jest-mock-extended';
import { createMock } from '@golevelup/ts-jest';
import * as bcrypt from 'bcrypt';
import { AuthService } from '../auth.service';
import { PrismaService } from '@prisma/prisma.service';
import { RedisService } from '@common/redis/redis.service';
import { JwtService } from '@nestjs/jwt';

// Mock bcrypt at module level
jest.mock('bcrypt');
const mockedBcrypt = jest.mocked(bcrypt);

describe('AuthService', () => {
  let service: AuthService;
  let prisma: DeepMockProxy<PrismaService>;
  let redis: jest.Mocked<RedisService>;
  let jwtService: jest.Mocked<JwtService>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: mockDeep<PrismaService>() },
        { provide: RedisService, useValue: createMock<RedisService>() },
        { provide: JwtService, useValue: createMock<JwtService>() },
      ],
    }).compile();

    service = module.get(AuthService);
    prisma = module.get(PrismaService);
    redis = module.get(RedisService);
    jwtService = module.get(JwtService);
  });

  describe('register', () => {
    const dto = {
      email: 'new@test.com',
      password: 'SecureP@ss123',
      name: 'Test User',
    };

    it('creates user with hashed password', async () => {
      // Arrange
      prisma.user.findUnique.mockResolvedValue(null);
      mockedBcrypt.hash.mockResolvedValue('$2b$12$hashedpassword' as never);
      prisma.user.create.mockResolvedValue({
        id: 'user-1',
        email: dto.email,
        name: dto.name,
        password: '$2b$12$hashedpassword',
        role: 'USER',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // Act
      const result = await service.register(dto);

      // Assert
      expect(prisma.user.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          email: dto.email,
          password: '$2b$12$hashedpassword',
        }),
      });
      expect(result.email).toBe(dto.email);
      // Password must NOT be in response
      expect(result).not.toHaveProperty('password');
    });

    it('throws ConflictException on duplicate email', async () => {
      // Arrange
      prisma.user.findUnique.mockResolvedValue({
        id: 'existing-user',
        email: dto.email,
      } as any);

      // Act & Assert
      await expect(service.register(dto)).rejects.toThrow(ConflictException);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('hashes password with cost factor 12', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue({} as any);
      mockedBcrypt.hash.mockResolvedValue('hashed' as never);

      await service.register(dto);

      expect(mockedBcrypt.hash).toHaveBeenCalledWith(dto.password, 12);
    });
  });

  describe('login', () => {
    const credentials = { email: 'user@test.com', password: 'Test@123' };

    it('returns tokens on valid credentials', async () => {
      // Arrange
      const user = {
        id: 'user-1',
        email: credentials.email,
        password: '$2b$12$realHash',
        role: 'USER',
        status: 1,
      };
      prisma.user.findUnique.mockResolvedValue(user as any);
      mockedBcrypt.compare.mockResolvedValue(true as never);
      jwtService.signAsync.mockResolvedValueOnce('access-token');
      jwtService.signAsync.mockResolvedValueOnce('refresh-token');

      // Act
      const result = await service.login(credentials);

      // Assert
      expect(result.accessToken).toBe('access-token');
      expect(result.refreshToken).toBe('refresh-token');
    });

    it('throws UnauthorizedException on wrong password', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        password: '$2b$12$realHash',
      } as any);
      mockedBcrypt.compare.mockResolvedValue(false as never);

      await expect(service.login(credentials)).rejects.toThrow(UnauthorizedException);
    });

    it('throws UnauthorizedException on non-existent email', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.login(credentials)).rejects.toThrow(UnauthorizedException);
    });

    it('performs constant-time comparison even when user not found', async () => {
      // WHY: Prevent timing attack — attacker cannot determine if email exists
      // by measuring response time
      prisma.user.findUnique.mockResolvedValue(null);

      const start = Date.now();
      await expect(service.login(credentials)).rejects.toThrow();
      const duration = Date.now() - start;

      // bcrypt.compare should still run against dummy hash
      expect(mockedBcrypt.compare).toHaveBeenCalled();
    });

    it('stores refresh token in Redis with TTL', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        password: 'hash',
        role: 'USER',
        status: 1,
      } as any);
      mockedBcrypt.compare.mockResolvedValue(true as never);
      jwtService.signAsync.mockResolvedValue('token');

      await service.login(credentials);

      expect(redis.set).toHaveBeenCalledWith(
        expect.stringContaining('refresh:user-1'),
        expect.any(String),
        expect.objectContaining({ ttl: expect.any(Number) }),
      );
    });

    it('rejects login for banned user (status = -1)', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        password: 'hash',
        status: -1, // banned
      } as any);
      mockedBcrypt.compare.mockResolvedValue(true as never);

      await expect(service.login(credentials)).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('logout', () => {
    it('removes refresh token from Redis', async () => {
      await service.logout('user-1');

      expect(redis.del).toHaveBeenCalledWith(
        expect.stringContaining('refresh:user-1'),
      );
    });

    it('adds access token to blacklist', async () => {
      await service.logout('user-1', 'access-token-to-blacklist');

      expect(redis.set).toHaveBeenCalledWith(
        expect.stringContaining('blacklist:'),
        '1',
        expect.objectContaining({ ttl: expect.any(Number) }),
      );
    });
  });
});
```

### 17.2.4 Test Pattern: Guards

Guards kiểm soát quyền truy cập — **BẮT BUỘC** coverage 100%.

```ts
// src/common/guards/__tests__/jwt-auth.guard.spec.ts

import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createMock } from '@golevelup/ts-jest';
import { JwtAuthGuard } from '../jwt-auth.guard';

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let reflector: jest.Mocked<Reflector>;

  beforeEach(() => {
    reflector = createMock<Reflector>();
    guard = new JwtAuthGuard(reflector);
  });

  it('allows public routes (IS_PUBLIC decorator)', () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    const context = createMock<ExecutionContext>();

    const result = guard.canActivate(context);

    expect(result).toBe(true);
  });

  it('calls super.canActivate for protected routes', () => {
    reflector.getAllAndOverride.mockReturnValue(false);
    const context = createMock<ExecutionContext>();

    // JwtAuthGuard extends AuthGuard('jwt'), so canActivate
    // delegates to Passport strategy
    expect(() => guard.canActivate(context)).not.toThrow();
  });
});
```

```ts
// src/common/guards/__tests__/roles.guard.spec.ts

import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createMock } from '@golevelup/ts-jest';
import { RolesGuard } from '../roles.guard';

describe('RolesGuard', () => {
  let guard: RolesGuard;
  let reflector: jest.Mocked<Reflector>;

  beforeEach(() => {
    reflector = createMock<Reflector>();
    guard = new RolesGuard(reflector);
  });

  function createContextWithUser(role: string): ExecutionContext {
    const context = createMock<ExecutionContext>();
    context.switchToHttp().getRequest.mockReturnValue({
      user: { id: 'user-1', role },
    });
    return context;
  }

  it('allows access when no roles required', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const context = createContextWithUser('USER');

    expect(guard.canActivate(context)).toBe(true);
  });

  it('allows ADMIN to access ADMIN-only route', () => {
    reflector.getAllAndOverride.mockReturnValue(['ADMIN']);
    const context = createContextWithUser('ADMIN');

    expect(guard.canActivate(context)).toBe(true);
  });

  it('denies USER access to ADMIN-only route', () => {
    reflector.getAllAndOverride.mockReturnValue(['ADMIN']);
    const context = createContextWithUser('USER');

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('allows when user has any of multiple required roles', () => {
    reflector.getAllAndOverride.mockReturnValue(['ADMIN', 'SELLER']);
    const context = createContextWithUser('SELLER');

    expect(guard.canActivate(context)).toBe(true);
  });

  it('denies when user has none of required roles', () => {
    reflector.getAllAndOverride.mockReturnValue(['ADMIN', 'SELLER']);
    const context = createContextWithUser('USER');

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });
});
```

### 17.2.5 Coverage Targets theo Module

| Module | Target | Lý do |
|--------|--------|-------|
| `auth/` | 100% | Bảo mật — lỗi ở đây = toàn bộ hệ thống bị compromised |
| `payment/` | 100% | Tiền bạc — lỗi ở đây = thiệt hại tài chính |
| `order/` | 100% | Nghiệp vụ core — oversell, wrong state = mất khách |
| `flash-sale/` | 95%+ | Nghiệp vụ quan trọng, xử lý concurrent cao |
| `product/` | 90%+ | CRUD + inventory logic |
| `cart/` | 90%+ | Logic merge, conflict detection |
| `voucher/` | 90%+ | Discount calculation phải chính xác |
| `user/` | 85%+ | Profile CRUD đơn giản |
| `common/guards/` | 100% | Security layer |
| `common/pipes/` | 90%+ | Input validation |
| `common/interceptors/` | 90%+ | Response transformation |
| Controllers | 70%+ | Mainly routing + delegation, tested via E2E |

### 17.2.6 Chạy Unit Tests

Thêm scripts vào `backend/package.json`:

```json
{
  "scripts": {
    "test": "jest",
    "test:unit": "jest --config jest.config.ts",
    "test:unit:watch": "jest --config jest.config.ts --watch",
    "test:unit:coverage": "jest --config jest.config.ts --coverage",
    "test:unit:ci": "jest --config jest.config.ts --coverage --ci --reporters=default --reporters=jest-junit"
  }
}
```

---

## 17.3: Integration Tests

### WHY — Tại sao cần integration test khi đã có unit test

Unit test mock tất cả dependencies → **KHÔNG THỂ** phát hiện:
- Query SQL sai (Prisma generate sai query)
- Transaction logic lỗi (deadlock, isolation level)
- Redis serialization/deserialization bug
- Database constraint violations mà code không handle
- Race condition giữa 2 concurrent operations

**Integration test chạy với real DB + real Redis** (test instances) để phát hiện những bug này.

### 17.3.1 Test Infrastructure: Testcontainers

Testcontainers tự động tạo và hủy Docker containers cho mỗi test suite.
Không cần cài đặt DB/Redis trên máy developer — chỉ cần Docker.

#### Cài đặt

```bash
npm install -D testcontainers @testcontainers/postgresql
```

#### File: `backend/test/setup.ts`

```ts
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer, StartedTestContainer } from 'testcontainers';
import { execSync } from 'child_process';
import path from 'path';

let postgresContainer: StartedPostgreSqlContainer;
let redisContainer: StartedTestContainer;

// Called once before ALL integration/e2e tests
export async function setup(): Promise<void> {
  console.log('🔄 Starting test containers...');

  // Start PostgreSQL and Redis in parallel
  const [pg, rd] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('flash_sale_test')
      .withUsername('test')
      .withPassword('test')
      .withExposedPorts(5432)
      .start(),
    new GenericContainer('redis:7-alpine')
      .withExposedPorts(6379)
      .start(),
  ]);

  postgresContainer = pg;
  redisContainer = rd;

  // Set environment variables for the test process
  const dbUrl = `postgresql://test:test@${pg.getHost()}:${pg.getMappedPort(5432)}/flash_sale_test`;
  process.env.DATABASE_URL = dbUrl;
  process.env.REDIS_HOST = rd.getHost();
  process.env.REDIS_PORT = rd.getMappedPort(6379).toString();

  // Run Prisma migrations on test database
  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: 'pipe',
  });

  // Seed minimal test data
  execSync('npx prisma db seed', {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: 'pipe',
  });

  console.log('✅ Test containers ready');
}

// Called once after ALL tests complete
export async function teardown(): Promise<void> {
  console.log('🔄 Stopping test containers...');

  await Promise.all([
    postgresContainer?.stop(),
    redisContainer?.stop(),
  ]);

  console.log('✅ Test containers stopped');
}

// Export for globalSetup/globalTeardown
module.exports = { setup, teardown };
```

#### File: `backend/test/test-utils.ts`

```ts
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { AppModule } from '@app/app.module';
import { PrismaService } from '@prisma/prisma.service';

/**
 * Creates a fully wired NestJS application for integration/e2e tests.
 * Uses real DB and Redis from testcontainers.
 */
export async function createTestApp(): Promise<INestApplication> {
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication();

  // Apply same pipes/guards/interceptors as production
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  app.setGlobalPrefix('api/v1');

  await app.init();
  return app;
}

/**
 * Truncates all tables in the test database.
 * Call this between test suites to ensure isolation.
 */
export async function truncateAllTables(prisma: PrismaService): Promise<void> {
  const tablenames = await prisma.$queryRaw<
    Array<{ tablename: string }>
  >`SELECT tablename FROM pg_tables WHERE schemaname='public'`;

  const tables = tablenames
    .map(({ tablename }) => tablename)
    .filter((name) => name !== '_prisma_migrations')
    .map((name) => `"public"."${name}"`)
    .join(', ');

  if (tables.length > 0) {
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} CASCADE`);
  }
}

/**
 * Creates a test user and returns auth token.
 */
export async function createAuthenticatedUser(
  app: INestApplication,
  overrides: Partial<{ email: string; password: string; role: string }> = {},
): Promise<{ userId: string; token: string }> {
  const request = await import('supertest');
  const email = overrides.email ?? `test-${Date.now()}@test.com`;
  const password = overrides.password ?? 'Test@123456';

  // Register
  const registerRes = await request.default(app.getHttpServer())
    .post('/api/v1/auth/register')
    .send({ email, password, name: 'Test User' });

  // Login
  const loginRes = await request.default(app.getHttpServer())
    .post('/api/v1/auth/login')
    .send({ email, password });

  return {
    userId: loginRes.body.data.user.id,
    token: loginRes.body.data.accessToken,
  };
}
```

### 17.3.2 Integration Test: Order Service

Test order service với real DB để kiểm tra transaction integrity, FK constraints, và race conditions.

```ts
// test/integration/order.integration.spec.ts

import { INestApplication } from '@nestjs/common';
import { PrismaService } from '@prisma/prisma.service';
import { OrderService } from '@modules/order/order.service';
import { createTestApp, truncateAllTables } from '../test-utils';

describe('OrderService (Integration)', () => {
  let app: INestApplication;
  let orderService: OrderService;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    orderService = app.get(OrderService);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await truncateAllTables(prisma);
    // Seed required data for order tests
    await seedOrderTestData(prisma);
  });

  describe('createOrder', () => {
    it('creates order and decrements stock in single transaction', async () => {
      // Arrange
      const initialStock = await prisma.sku.findUnique({
        where: { id: SEED_SKU_ID },
        select: { stock: true },
      });

      // Act
      const order = await orderService.createOrder({
        userId: SEED_USER_ID,
        items: [{ skuId: SEED_SKU_ID, quantity: 2 }],
        addressId: SEED_ADDRESS_ID,
      });

      // Assert: order created
      expect(order.status).toBe('PENDING');
      expect(order.items).toHaveLength(1);
      expect(order.items[0].quantity).toBe(2);

      // Assert: stock decremented
      const updatedStock = await prisma.sku.findUnique({
        where: { id: SEED_SKU_ID },
        select: { stock: true },
      });
      expect(updatedStock!.stock).toBe(initialStock!.stock - 2);
    });

    it('rolls back entire transaction when stock insufficient', async () => {
      // Arrange: set stock to 1
      await prisma.sku.update({
        where: { id: SEED_SKU_ID },
        data: { stock: 1 },
      });

      // Act & Assert
      await expect(
        orderService.createOrder({
          userId: SEED_USER_ID,
          items: [{ skuId: SEED_SKU_ID, quantity: 5 }],
          addressId: SEED_ADDRESS_ID,
        }),
      ).rejects.toThrow('Insufficient stock');

      // Assert: stock unchanged (transaction rolled back)
      const stock = await prisma.sku.findUnique({
        where: { id: SEED_SKU_ID },
        select: { stock: true },
      });
      expect(stock!.stock).toBe(1);

      // Assert: no order created
      const orders = await prisma.order.findMany({
        where: { userId: SEED_USER_ID },
      });
      expect(orders).toHaveLength(0);
    });

    it('prevents oversell under concurrent requests', async () => {
      // Arrange: only 3 items in stock
      await prisma.sku.update({
        where: { id: SEED_SKU_ID },
        data: { stock: 3 },
      });

      // Act: 10 concurrent order attempts, each requesting 1 item
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, (_, i) =>
          orderService.createOrder({
            userId: `user-${i}`,
            items: [{ skuId: SEED_SKU_ID, quantity: 1 }],
            addressId: SEED_ADDRESS_ID,
          }),
        ),
      );

      // Assert: exactly 3 succeeded, 7 failed
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      expect(fulfilled.length).toBe(3);
      expect(rejected.length).toBe(7);

      // Assert: stock is exactly 0 (no oversell)
      const stock = await prisma.sku.findUnique({
        where: { id: SEED_SKU_ID },
        select: { stock: true },
      });
      expect(stock!.stock).toBe(0);
    });
  });

  describe('cancelOrder', () => {
    it('restores stock when order cancelled', async () => {
      // Arrange
      const order = await orderService.createOrder({
        userId: SEED_USER_ID,
        items: [{ skuId: SEED_SKU_ID, quantity: 2 }],
        addressId: SEED_ADDRESS_ID,
      });
      const stockAfterOrder = await prisma.sku.findUnique({
        where: { id: SEED_SKU_ID },
        select: { stock: true },
      });

      // Act
      await orderService.cancelOrder(order.id, SEED_USER_ID);

      // Assert: stock restored
      const stockAfterCancel = await prisma.sku.findUnique({
        where: { id: SEED_SKU_ID },
        select: { stock: true },
      });
      expect(stockAfterCancel!.stock).toBe(stockAfterOrder!.stock + 2);
    });

    it('rejects cancellation of shipped order', async () => {
      const order = await orderService.createOrder({
        userId: SEED_USER_ID,
        items: [{ skuId: SEED_SKU_ID, quantity: 1 }],
        addressId: SEED_ADDRESS_ID,
      });

      // Simulate: PENDING → PAID → SHIPPED
      await prisma.order.update({
        where: { id: order.id },
        data: { status: 'SHIPPED' },
      });

      await expect(
        orderService.cancelOrder(order.id, SEED_USER_ID),
      ).rejects.toThrow('Cannot cancel shipped order');
    });
  });
});

// Helper: seed test data
async function seedOrderTestData(prisma: PrismaService): Promise<void> {
  await prisma.user.create({
    data: { id: SEED_USER_ID, email: 'buyer@test.com', password: 'hashed', name: 'Buyer' },
  });
  await prisma.shop.create({
    data: { id: SEED_SHOP_ID, ownerId: 'seller-1', name: 'Test Shop' },
  });
  await prisma.product.create({
    data: { id: SEED_PRODUCT_ID, shopId: SEED_SHOP_ID, name: 'Widget', status: 1 },
  });
  await prisma.sku.create({
    data: { id: SEED_SKU_ID, productId: SEED_PRODUCT_ID, stock: 100, price: 50000 },
  });
  await prisma.address.create({
    data: { id: SEED_ADDRESS_ID, userId: SEED_USER_ID, address: '123 Test St' },
  });
}

const SEED_USER_ID = '00000000-0000-0000-0000-000000000001';
const SEED_SHOP_ID = '00000000-0000-0000-0000-000000000010';
const SEED_PRODUCT_ID = '00000000-0000-0000-0000-000000000100';
const SEED_SKU_ID = '00000000-0000-0000-0000-000000001000';
const SEED_ADDRESS_ID = '00000000-0000-0000-0000-000000010000';
```

### 17.3.3 Integration Test: Flash Sale Race Condition

Đây là test **QUAN TRỌNG NHẤT** — xác minh không có oversell trong flash sale.

```ts
// test/integration/flash-sale.integration.spec.ts

describe('FlashSale Oversell Prevention (Integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flashSaleService: FlashSaleService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    flashSaleService = app.get(FlashSaleService);
  });

  afterAll(async () => { await app.close(); });

  beforeEach(async () => {
    await truncateAllTables(prisma);
    await seedFlashSaleData(prisma);
  });

  it('ZERO oversell with 100 concurrent purchases for 10 items', async () => {
    const TOTAL_STOCK = 10;
    const CONCURRENT_BUYERS = 100;

    // Arrange: flash sale campaign with 10 items
    await prisma.flashSaleCampaign.create({
      data: {
        id: CAMPAIGN_ID,
        skuId: SEED_SKU_ID,
        flashSaleStock: TOTAL_STOCK,
        flashSalePrice: 10000,
        startTime: new Date(Date.now() - 60000), // already started
        endTime: new Date(Date.now() + 3600000),
      },
    });

    // Act: 100 concurrent purchase attempts
    const results = await Promise.allSettled(
      Array.from({ length: CONCURRENT_BUYERS }, (_, i) =>
        flashSaleService.purchaseFlashSale({
          userId: `buyer-${i}`,
          campaignId: CAMPAIGN_ID,
          quantity: 1,
        }),
      ),
    );

    // Assert: EXACTLY 10 succeeded
    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');

    expect(succeeded.length).toBe(TOTAL_STOCK);
    expect(failed.length).toBe(CONCURRENT_BUYERS - TOTAL_STOCK);

    // Assert: DB stock is exactly 0
    const campaign = await prisma.flashSaleCampaign.findUnique({
      where: { id: CAMPAIGN_ID },
    });
    expect(campaign!.flashSaleStock).toBe(0);

    // Assert: exactly 10 orders in DB
    const orders = await prisma.order.count({
      where: { flashSaleCampaignId: CAMPAIGN_ID },
    });
    expect(orders).toBe(TOTAL_STOCK);
  });

  it('rejects purchase after campaign ends', async () => {
    await prisma.flashSaleCampaign.create({
      data: {
        id: CAMPAIGN_ID,
        skuId: SEED_SKU_ID,
        flashSaleStock: 100,
        flashSalePrice: 10000,
        startTime: new Date(Date.now() - 7200000),
        endTime: new Date(Date.now() - 3600000), // ended 1 hour ago
      },
    });

    await expect(
      flashSaleService.purchaseFlashSale({
        userId: 'buyer-1',
        campaignId: CAMPAIGN_ID,
        quantity: 1,
      }),
    ).rejects.toThrow('Campaign has ended');
  });

  it('limits one purchase per user per campaign', async () => {
    await prisma.flashSaleCampaign.create({
      data: {
        id: CAMPAIGN_ID,
        skuId: SEED_SKU_ID,
        flashSaleStock: 100,
        flashSalePrice: 10000,
        startTime: new Date(Date.now() - 60000),
        endTime: new Date(Date.now() + 3600000),
      },
    });

    // First purchase succeeds
    await flashSaleService.purchaseFlashSale({
      userId: 'buyer-1',
      campaignId: CAMPAIGN_ID,
      quantity: 1,
    });

    // Second purchase from same user fails
    await expect(
      flashSaleService.purchaseFlashSale({
        userId: 'buyer-1',
        campaignId: CAMPAIGN_ID,
        quantity: 1,
      }),
    ).rejects.toThrow('Already purchased');
  });
});
```

### 17.3.4 Integration Test Config

```ts
// backend/jest-integration.config.ts

import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/test/integration/**/*.spec.ts'],
  moduleNameMapper: {
    '^@app/(.*)$': '<rootDir>/src/$1',
    '^@common/(.*)$': '<rootDir>/src/common/$1',
    '^@modules/(.*)$': '<rootDir>/src/modules/$1',
    '^@prisma/(.*)$': '<rootDir>/src/prisma/$1',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json', diagnostics: false }],
  },
  globalSetup: '<rootDir>/test/setup.ts',
  globalTeardown: '<rootDir>/test/teardown.ts',
  // Integration tests need more time (DB operations)
  testTimeout: 30000,
  // Run serially — shared DB state
  maxWorkers: 1,
  verbose: true,
};

export default config;
```

---

## 17.4: E2E Tests (Supertest)

### WHY — Tại sao cần E2E test

E2E test kiểm tra **toàn bộ user journey** qua HTTP endpoints thật — từ request đến response,
bao gồm middleware, guards, pipes, controllers, services, DB. Đây là test gần nhất với
cách user thực sự sử dụng hệ thống.

Phát hiện được:
- Middleware configuration sai (CORS, rate limit)
- DTO validation thiếu field
- Response format không match API contract
- Guard composition lỗi (role + ownership)
- Transaction spanning multiple services

### 17.4.1 E2E Config

```ts
// backend/jest-e2e.config.ts

import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/test/e2e/**/*.e2e-spec.ts'],
  moduleNameMapper: {
    '^@app/(.*)$': '<rootDir>/src/$1',
    '^@common/(.*)$': '<rootDir>/src/common/$1',
    '^@modules/(.*)$': '<rootDir>/src/modules/$1',
    '^@prisma/(.*)$': '<rootDir>/src/prisma/$1',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json', diagnostics: false }],
  },
  globalSetup: '<rootDir>/test/setup.ts',
  globalTeardown: '<rootDir>/test/teardown.ts',
  testTimeout: 60000,
  maxWorkers: 1,
  verbose: true,
};

export default config;
```

### 17.4.2 Critical Flow 1: Buyer Happy Path

Đây là flow phổ biến nhất — buyer đăng ký, mua hàng, thanh toán.

```ts
// test/e2e/buyer-flow.e2e-spec.ts

import * as request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { createTestApp, truncateAllTables } from '../test-utils';
import { PrismaService } from '@prisma/prisma.service';

describe('Buyer Happy Path (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await truncateAllTables(prisma);
    await seedProductData(prisma);
  });

  it('complete buyer journey: register → login → cart → checkout → pay', async () => {
    const server = app.getHttpServer();

    // === STEP 1: Register ===
    const registerRes = await request(server)
      .post('/api/v1/auth/register')
      .send({
        email: 'buyer@test.com',
        password: 'SecureP@ss123',
        name: 'Happy Buyer',
      })
      .expect(201);

    expect(registerRes.body.data).toHaveProperty('id');
    expect(registerRes.body.data.email).toBe('buyer@test.com');
    // Password must NOT be in response
    expect(registerRes.body.data).not.toHaveProperty('password');

    // === STEP 2: Login ===
    const loginRes = await request(server)
      .post('/api/v1/auth/login')
      .send({
        email: 'buyer@test.com',
        password: 'SecureP@ss123',
      })
      .expect(200);

    const { accessToken } = loginRes.body.data;
    expect(accessToken).toBeDefined();
    expect(loginRes.body.data.refreshToken).toBeDefined();

    // === STEP 3: Browse products ===
    const productsRes = await request(server)
      .get('/api/v1/products')
      .expect(200);

    expect(productsRes.body.data.items.length).toBeGreaterThan(0);
    const productId = productsRes.body.data.items[0].id;

    // === STEP 4: View product detail ===
    const productRes = await request(server)
      .get(`/api/v1/products/${productId}`)
      .expect(200);

    expect(productRes.body.data.skus.length).toBeGreaterThan(0);
    const skuId = productRes.body.data.skus[0].id;

    // === STEP 5: Add to cart ===
    await request(server)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ skuId, quantity: 2 })
      .expect(201);

    // Verify cart
    const cartRes = await request(server)
      .get('/api/v1/cart')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(cartRes.body.data.items).toHaveLength(1);
    expect(cartRes.body.data.items[0].quantity).toBe(2);

    // === STEP 6: Create address ===
    const addressRes = await request(server)
      .post('/api/v1/addresses')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        recipientName: 'Happy Buyer',
        phone: '0901234567',
        address: '123 Nguyen Hue, Q1, HCMC',
      })
      .expect(201);

    const addressId = addressRes.body.data.id;

    // === STEP 7: Checkout ===
    const checkoutRes = await request(server)
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ addressId })
      .expect(201);

    expect(checkoutRes.body.data.orders).toHaveLength(1);
    expect(checkoutRes.body.data.payment).toBeDefined();
    expect(checkoutRes.body.data.payment.status).toBe('PENDING');

    const orderId = checkoutRes.body.data.orders[0].id;
    const paymentId = checkoutRes.body.data.payment.id;

    // === STEP 8: Simulate payment webhook (VNPay IPN) ===
    await request(server)
      .post('/api/v1/payments/webhook/vnpay')
      .send(createVNPayIPNPayload(paymentId, 'SUCCESS'))
      .expect(200);

    // === STEP 9: Verify order status = PAID ===
    const orderRes = await request(server)
      .get(`/api/v1/orders/${orderId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(orderRes.body.data.status).toBe('PAID');

    // === STEP 10: Cart should be empty after checkout ===
    const emptyCartRes = await request(server)
      .get('/api/v1/cart')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(emptyCartRes.body.data.items).toHaveLength(0);
  });

  it('rejects checkout with empty cart', async () => {
    const { token } = await registerAndLogin(app);

    await request(app.getHttpServer())
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${token}`)
      .send({ addressId: 'some-address-id' })
      .expect(400);
  });

  it('rejects checkout when product out of stock', async () => {
    const { token } = await registerAndLogin(app);

    // Set stock to 0
    await prisma.sku.updateMany({ data: { stock: 0 } });

    // Add to cart (might succeed depending on implementation)
    await request(app.getHttpServer())
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ skuId: SEED_SKU_ID, quantity: 1 });

    // Checkout should fail
    await request(app.getHttpServer())
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${token}`)
      .send({ addressId: SEED_ADDRESS_ID })
      .expect(409); // Conflict - stock changed
  });
});
```

### 17.4.3 Critical Flow 2: Seller Flow

```ts
// test/e2e/seller-flow.e2e-spec.ts

describe('Seller Flow (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => { await app.close(); });
  beforeEach(async () => { await truncateAllTables(prisma); });

  it('complete seller journey: register → apply → approve → create product → receive order', async () => {
    const server = app.getHttpServer();

    // 1. Register as user
    await request(server)
      .post('/api/v1/auth/register')
      .send({ email: 'seller@test.com', password: 'Test@123', name: 'Seller' })
      .expect(201);

    const loginRes = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'seller@test.com', password: 'Test@123' })
      .expect(200);
    const sellerToken = loginRes.body.data.accessToken;

    // 2. Apply to become seller
    const applicationRes = await request(server)
      .post('/api/v1/seller-applications')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        shopName: 'My Awesome Shop',
        description: 'Best products in town',
        businessLicense: 'BL-12345',
      })
      .expect(201);

    const applicationId = applicationRes.body.data.id;

    // 3. Admin approves application
    const adminToken = await getAdminToken(app);
    await request(server)
      .patch(`/api/v1/admin/seller-applications/${applicationId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' })
      .expect(200);

    // 4. Re-login to get updated role
    const reLoginRes = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'seller@test.com', password: 'Test@123' })
      .expect(200);
    const updatedToken = reLoginRes.body.data.accessToken;

    // 5. Create product (now as SELLER)
    const productRes = await request(server)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${updatedToken}`)
      .send({
        name: 'Amazing Widget',
        description: 'The best widget ever made',
        categoryId: SEED_CATEGORY_ID,
        skus: [
          { name: 'Default', price: 100000, stock: 50 },
          { name: 'Premium', price: 200000, stock: 20 },
        ],
      })
      .expect(201);

    expect(productRes.body.data.skus).toHaveLength(2);

    // 6. Verify product visible to buyers
    const publicProductRes = await request(server)
      .get(`/api/v1/products/${productRes.body.data.id}`)
      .expect(200);

    expect(publicProductRes.body.data.name).toBe('Amazing Widget');
  });

  it('rejects product creation before seller approval', async () => {
    // Register but don't apply
    const { token } = await registerAndLogin(app, 'notseller@test.com');

    await request(app.getHttpServer())
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Illegal Product',
        categoryId: SEED_CATEGORY_ID,
        skus: [{ name: 'Default', price: 100000, stock: 50 }],
      })
      .expect(403); // Forbidden - not a seller
  });
});
```

### 17.4.4 Critical Flow 3: Flash Sale Flow

```ts
// test/e2e/flash-sale.e2e-spec.ts

describe('Flash Sale Flow (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => { await app.close(); });
  beforeEach(async () => {
    await truncateAllTables(prisma);
    await seedFlashSaleE2EData(prisma);
  });

  it('flash sale: join queue → get checkout token → place order → pay', async () => {
    const server = app.getHttpServer();
    const { token: buyerToken } = await registerAndLogin(app, 'flashbuyer@test.com');

    // 1. View upcoming flash sale
    const campaignsRes = await request(server)
      .get('/api/v1/flash-sale/campaigns')
      .expect(200);

    expect(campaignsRes.body.data.items.length).toBeGreaterThan(0);
    const campaignId = campaignsRes.body.data.items[0].id;

    // 2. Join queue
    const queueRes = await request(server)
      .post(`/api/v1/flash-sale/campaigns/${campaignId}/queue`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(201);

    expect(queueRes.body.data.position).toBeDefined();

    // 3. Check checkout status (simulate getting checkout token)
    // In real scenario, this would be via WebSocket
    const statusRes = await request(server)
      .get(`/api/v1/flash-sale/campaigns/${campaignId}/checkout-status`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);

    // 4. Place flash sale order
    const orderRes = await request(server)
      .post('/api/v1/flash-sale/orders')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({
        campaignId,
        skuId: FLASH_SALE_SKU_ID,
        quantity: 1,
        addressId: SEED_ADDRESS_ID,
      })
      .expect(201);

    expect(orderRes.body.data.order.status).toBe('PENDING');
    expect(orderRes.body.data.payment).toBeDefined();

    // 5. Simulate payment
    await request(server)
      .post('/api/v1/payments/webhook/vnpay')
      .send(createVNPayIPNPayload(orderRes.body.data.payment.id, 'SUCCESS'))
      .expect(200);

    // 6. Verify final state
    const finalOrderRes = await request(server)
      .get(`/api/v1/orders/${orderRes.body.data.order.id}`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);

    expect(finalOrderRes.body.data.status).toBe('PAID');
    expect(finalOrderRes.body.data.flashSaleCampaignId).toBe(campaignId);
  });

  it('prevents duplicate flash sale purchase from same user', async () => {
    const server = app.getHttpServer();
    const { token: buyerToken } = await registerAndLogin(app, 'duplicate@test.com');

    // First purchase succeeds
    await request(server)
      .post('/api/v1/flash-sale/orders')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ campaignId: CAMPAIGN_ID, skuId: FLASH_SALE_SKU_ID, quantity: 1, addressId: SEED_ADDRESS_ID })
      .expect(201);

    // Second purchase fails
    await request(server)
      .post('/api/v1/flash-sale/orders')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ campaignId: CAMPAIGN_ID, skuId: FLASH_SALE_SKU_ID, quantity: 1, addressId: SEED_ADDRESS_ID })
      .expect(409); // Conflict - already purchased
  });
});
```

### 17.4.5 Critical Flow 4: Refund Flow

```ts
// test/e2e/refund-flow.e2e-spec.ts

describe('Refund Flow (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => { await app.close(); });
  beforeEach(async () => {
    await truncateAllTables(prisma);
    await seedRefundTestData(prisma);
  });

  it('complete refund: delivered order → request refund → admin approve → money returned', async () => {
    const server = app.getHttpServer();
    const buyerToken = await getBuyerToken(app);
    const adminToken = await getAdminToken(app);

    // Arrange: create a DELIVERED order
    const orderId = await createDeliveredOrder(app, prisma);

    // 1. Buyer requests refund
    const refundRequestRes = await request(server)
      .post(`/api/v1/orders/${orderId}/refund`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ reason: 'Product damaged on arrival', images: ['damage-photo.jpg'] })
      .expect(201);

    expect(refundRequestRes.body.data.status).toBe('REFUND_REQUESTED');

    // 2. Admin approves refund
    const refundId = refundRequestRes.body.data.refundId;
    await request(server)
      .patch(`/api/v1/admin/refunds/${refundId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' })
      .expect(200);

    // 3. Verify order status changed to REFUNDED
    const orderRes = await request(server)
      .get(`/api/v1/orders/${orderId}`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);

    expect(orderRes.body.data.status).toBe('REFUNDED');

    // 4. Verify stock restored
    const sku = await prisma.sku.findUnique({ where: { id: SEED_SKU_ID } });
    expect(sku!.stock).toBe(INITIAL_STOCK); // restored to original
  });

  it('rejects refund for non-delivered order', async () => {
    const buyerToken = await getBuyerToken(app);

    // Create PENDING order (not yet delivered)
    const orderId = await createPendingOrder(app, prisma);

    await request(app.getHttpServer())
      .post(`/api/v1/orders/${orderId}/refund`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ reason: 'Changed my mind' })
      .expect(400); // Bad Request - order not eligible for refund
  });
});
```

### 17.4.6 Critical Flow 5: Voucher Flow

```ts
// test/e2e/voucher-flow.e2e-spec.ts

describe('Voucher Flow (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => { await app.close(); });
  beforeEach(async () => {
    await truncateAllTables(prisma);
    await seedVoucherTestData(prisma);
  });

  it('claim voucher → apply at checkout → discount applied correctly', async () => {
    const server = app.getHttpServer();
    const { token: buyerToken } = await registerAndLogin(app, 'voucherbuyer@test.com');

    // 1. View available vouchers
    const vouchersRes = await request(server)
      .get('/api/v1/vouchers/available')
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);

    const voucherId = vouchersRes.body.data[0].id;

    // 2. Claim voucher
    await request(server)
      .post(`/api/v1/vouchers/${voucherId}/claim`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(201);

    // 3. Add item to cart (price: 500,000)
    await request(server)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ skuId: SEED_SKU_ID, quantity: 1 })
      .expect(201);

    // 4. Checkout with voucher (20% discount, max 50,000)
    const checkoutRes = await request(server)
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ addressId: SEED_ADDRESS_ID, voucherCode: 'SAVE20' })
      .expect(201);

    // Verify discount applied: 500,000 * 20% = 100,000 → capped at 50,000
    expect(checkoutRes.body.data.payment.amount).toBe(450_000);
    expect(checkoutRes.body.data.discount).toBe(50_000);

    // 5. Verify voucher used count incremented
    const voucher = await prisma.voucher.findUnique({ where: { id: voucherId } });
    expect(voucher!.usedCount).toBe(1);
  });

  it('rejects expired voucher', async () => {
    const { token } = await registerAndLogin(app, 'expired@test.com');

    // Create expired voucher
    await prisma.voucher.create({
      data: {
        id: 'expired-voucher',
        code: 'EXPIRED',
        type: 'PERCENTAGE',
        value: 10,
        maxUses: 100,
        usedCount: 0,
        startDate: new Date('2024-01-01'),
        endDate: new Date('2024-01-31'), // expired
      },
    });

    await request(app.getHttpServer())
      .post('/api/v1/vouchers/expired-voucher/claim')
      .set('Authorization', `Bearer ${token}`)
      .expect(410); // Gone - expired
  });

  it('rejects voucher with all uses consumed', async () => {
    const { token } = await registerAndLogin(app, 'nostock@test.com');

    await prisma.voucher.create({
      data: {
        id: 'depleted-voucher',
        code: 'DEPLETED',
        type: 'FIXED_AMOUNT',
        value: 10000,
        maxUses: 1,
        usedCount: 1, // already used by someone else
        startDate: new Date('2024-01-01'),
        endDate: new Date('2030-12-31'),
      },
    });

    await request(app.getHttpServer())
      .post('/api/v1/vouchers/depleted-voucher/claim')
      .set('Authorization', `Bearer ${token}`)
      .expect(409); // Conflict - no uses left
  });
});
```

### 17.4.7 Chạy E2E Tests

Thêm scripts vào `backend/package.json`:

```json
{
  "scripts": {
    "test:e2e": "jest --config jest-e2e.config.ts --runInBand",
    "test:integration": "jest --config jest-integration.config.ts --runInBand",
    "test:all": "npm run test:unit && npm run test:integration && npm run test:e2e"
  }
}
```

Lưu ý: `--runInBand` bắt buộc cho E2E/integration tests vì chúng chia sẻ DB state.

---

## 17.5: Load Test (k6)

### WHY — Tại sao cần load test

Functional test (unit/integration/E2E) chỉ kiểm tra **đúng/sai** — không kiểm tra **hiệu năng**.
Hệ thống có thể hoạt động đúng với 1 user nhưng sập với 1000 users vì:

- Database connection pool hết
- Redis memory đầy
- CPU spike do bcrypt/JSON serialize
- Memory leak do không close connections
- Deadlock dưới concurrent writes

Flash Sale là use case **PEAK TRAFFIC** — hàng ngàn users đổ vào cùng lúc trong vài giây.
Load test là **bắt buộc** trước go-live.

### Các loại performance test

| Loại | Mục đích | Khi nào chạy |
|------|----------|--------------|
| **Load test** | Verify system handles expected load | Pre-release |
| **Stress test** | Tìm breaking point | Trước capacity planning |
| **Soak test** | Phát hiện memory leak, connection leak | Trước production lần đầu |
| **Spike test** | Xử lý traffic đột ngột (flash sale) | Trước flash sale event |

### 17.5.1 k6 Setup

#### Cài đặt

```bash
# macOS
brew install k6

# Docker (recommended cho CI)
docker run --rm -v $(pwd)/k6:/scripts grafana/k6 run /scripts/flash-sale.js
```

#### File: `k6/helpers/config.js`

```js
// Base configuration shared across all load test scripts
export const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000/api/v1';
export const CAMPAIGN_ID = __ENV.CAMPAIGN_ID || 'test-campaign-1';
export const SKU_ID = __ENV.SKU_ID || 'test-sku-1';

// Performance thresholds — FAIL test if not met
export const COMMON_THRESHOLDS = {
  http_req_duration: ['p(50)<100', 'p(95)<500', 'p(99)<1000'],
  http_req_failed: ['rate<0.01'],  // < 1% error rate
};

// Headers helper
export function authHeaders(token) {
  return {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  };
}
```

#### File: `k6/helpers/auth.js`

```js
import http from 'k6/http';
import { BASE_URL } from './config.js';

// Pre-created test users for load testing
// These must exist in the test database BEFORE running load tests
export function loginTestUser(userId) {
  const res = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({
      email: `loadtest-user-${userId}@test.com`,
      password: 'LoadTest@123',
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );

  if (res.status !== 200) {
    console.error(`Login failed for user ${userId}: ${res.status} ${res.body}`);
    return null;
  }

  return res.json('data.accessToken');
}
```

### 17.5.2 Flash Sale Load Test

Đây là test **QUAN TRỌNG NHẤT** — mô phỏng 10k users đồng thời mua hàng flash sale.

```js
// k6/flash-sale.js

import http from 'k6/http';
import { check, sleep, fail } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';
import { BASE_URL, CAMPAIGN_ID, SKU_ID, authHeaders } from './helpers/config.js';
import { loginTestUser } from './helpers/auth.js';

// === Custom Metrics ===
const ordersPlaced = new Counter('flash_sale_orders_placed');
const oversellErrors = new Counter('flash_sale_oversell_errors');
const queueJoinTime = new Trend('flash_sale_queue_join_time');
const orderPlaceTime = new Trend('flash_sale_order_place_time');
const checkoutSuccessRate = new Rate('flash_sale_checkout_success_rate');

// === Test Configuration ===
export const options = {
  scenarios: {
    // Scenario 1: Flash sale spike
    flash_sale_spike: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 1000 },    // Ramp up: 0 → 1000 trong 10s
        { duration: '20s', target: 10000 },   // Ramp up: 1000 → 10000 trong 20s
        { duration: '30s', target: 10000 },   // Sustain: giữ 10000 trong 30s
        { duration: '10s', target: 0 },        // Ramp down: 10000 → 0 trong 10s
      ],
      gracefulRampDown: '10s',
    },
  },

  thresholds: {
    // Response time thresholds
    http_req_duration: [
      'p(50)<100',    // 50th percentile < 100ms
      'p(95)<500',    // 95th percentile < 500ms
      'p(99)<1000',   // 99th percentile < 1s
    ],
    // Error rate < 5% (some requests will legitimately fail: sold out)
    http_req_failed: ['rate<0.05'],
    // ZERO oversell — this is the HARD requirement
    flash_sale_oversell_errors: ['count==0'],
    // Queue join should be fast
    flash_sale_queue_join_time: ['p(95)<200'],
    // Order placement (includes stock check + DB write)
    flash_sale_order_place_time: ['p(95)<1000'],
  },
};

// === Setup: runs once before test ===
export function setup() {
  // Verify test infrastructure is ready
  const healthRes = http.get(`${BASE_URL}/health`);
  if (healthRes.status !== 200) {
    fail('API server is not healthy');
  }

  // Verify campaign exists
  const campaignRes = http.get(`${BASE_URL}/flash-sale/campaigns/${CAMPAIGN_ID}`);
  if (campaignRes.status !== 200) {
    fail(`Campaign ${CAMPAIGN_ID} not found`);
  }

  const campaign = campaignRes.json('data');
  console.log(`Flash Sale Campaign: ${campaign.name}`);
  console.log(`Stock: ${campaign.flashSaleStock} items`);
  console.log(`Price: ${campaign.flashSalePrice} VND`);

  return { campaignStock: campaign.flashSaleStock };
}

// === Main test function: runs per VU per iteration ===
export default function (data) {
  const userId = __VU; // Virtual User ID (unique per VU)

  // Step 1: Login
  const token = loginTestUser(userId);
  if (!token) {
    checkoutSuccessRate.add(0);
    return; // Skip if login failed
  }

  // Step 2: Join flash sale queue
  const queueStart = Date.now();
  const queueRes = http.post(
    `${BASE_URL}/flash-sale/campaigns/${CAMPAIGN_ID}/queue`,
    null,
    authHeaders(token),
  );
  queueJoinTime.add(Date.now() - queueStart);

  const queueOk = check(queueRes, {
    'queue join status 201': (r) => r.status === 201,
    'queue position received': (r) => r.json('data.position') !== undefined,
  });

  if (!queueOk) {
    checkoutSuccessRate.add(0);
    return;
  }

  // Step 3: Poll for checkout eligibility
  // In production, this would be via WebSocket; for load test, we poll
  let canCheckout = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    sleep(1); // Wait 1 second between polls

    const statusRes = http.get(
      `${BASE_URL}/flash-sale/campaigns/${CAMPAIGN_ID}/checkout-status`,
      authHeaders(token),
    );

    if (statusRes.json('data.canCheckout') === true) {
      canCheckout = true;
      break;
    }

    // If sold out, stop polling
    if (statusRes.json('data.soldOut') === true) {
      checkoutSuccessRate.add(0);
      return;
    }
  }

  if (!canCheckout) {
    checkoutSuccessRate.add(0);
    return;
  }

  // Step 4: Place flash sale order
  const orderStart = Date.now();
  const orderRes = http.post(
    `${BASE_URL}/flash-sale/orders`,
    JSON.stringify({
      campaignId: CAMPAIGN_ID,
      skuId: SKU_ID,
      quantity: 1,
    }),
    authHeaders(token),
  );
  orderPlaceTime.add(Date.now() - orderStart);

  // Step 5: Verify result
  if (orderRes.status === 201) {
    ordersPlaced.add(1);
    checkoutSuccessRate.add(1);

    check(orderRes, {
      'order created': (r) => r.json('data.order.id') !== undefined,
      'payment link received': (r) => r.json('data.payment') !== undefined,
    });
  } else if (orderRes.status === 409) {
    // Sold out — expected for most users
    checkoutSuccessRate.add(0);
  } else if (orderRes.status === 500 && orderRes.body.includes('OVERSELL')) {
    // THIS SHOULD NEVER HAPPEN
    oversellErrors.add(1);
    console.error(`OVERSELL DETECTED for VU ${__VU}!`);
  } else {
    checkoutSuccessRate.add(0);
    console.warn(`Unexpected response: ${orderRes.status} ${orderRes.body}`);
  }
}

// === Teardown: runs once after test ===
export function teardown(data) {
  // Verify final stock count
  const campaignRes = http.get(`${BASE_URL}/flash-sale/campaigns/${CAMPAIGN_ID}`);
  const finalStock = campaignRes.json('data.flashSaleStock');

  console.log(`\n=== Flash Sale Results ===`);
  console.log(`Initial stock: ${data.campaignStock}`);
  console.log(`Final stock: ${finalStock}`);
  console.log(`Expected orders: ${data.campaignStock}`);

  if (finalStock < 0) {
    console.error(`CRITICAL: OVERSELL DETECTED! Stock is negative: ${finalStock}`);
  } else if (finalStock === 0) {
    console.log(`SUCCESS: All items sold, no oversell`);
  } else {
    console.log(`INFO: ${finalStock} items remaining (some users didn't complete checkout)`);
  }
}
```

### 17.5.3 Normal Checkout Load Test

```js
// k6/checkout.js

import http from 'k6/http';
import { check, sleep } from 'k6';
import { COMMON_THRESHOLDS, BASE_URL, authHeaders } from './helpers/config.js';
import { loginTestUser } from './helpers/auth.js';

export const options = {
  scenarios: {
    normal_checkout: {
      executor: 'constant-vus',
      vus: 1000,
      duration: '2m',
    },
  },
  thresholds: {
    ...COMMON_THRESHOLDS,
    'http_req_duration{name:checkout}': ['p(95)<1000'], // checkout can be slower
  },
};

export default function () {
  const token = loginTestUser(__VU);
  if (!token) return;

  const headers = authHeaders(token);

  // 1. Add item to cart
  const cartRes = http.post(
    `${BASE_URL}/cart/items`,
    JSON.stringify({ skuId: 'load-test-sku', quantity: 1 }),
    { ...headers, tags: { name: 'add_to_cart' } },
  );
  check(cartRes, { 'cart item added': (r) => r.status === 201 });

  // 2. Checkout
  const checkoutRes = http.post(
    `${BASE_URL}/checkout`,
    JSON.stringify({ addressId: 'load-test-address' }),
    { ...headers, tags: { name: 'checkout' } },
  );
  check(checkoutRes, { 'checkout success': (r) => r.status === 201 });

  sleep(1); // Think time between iterations
}
```

### 17.5.4 Product Listing Load Test

```js
// k6/listing.js

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';
import { COMMON_THRESHOLDS, BASE_URL } from './helpers/config.js';

const cacheHitRate = new Rate('cache_hit_rate');

export const options = {
  scenarios: {
    product_listing: {
      executor: 'constant-vus',
      vus: 5000,
      duration: '3m',
    },
  },
  thresholds: {
    ...COMMON_THRESHOLDS,
    // Listings should be cached — very fast
    'http_req_duration{name:list_products}': ['p(95)<50'],
    // Cache hit rate should be high
    cache_hit_rate: ['rate>0.90'],
  },
};

export default function () {
  // Scenario 1: List products with pagination
  const page = Math.ceil(Math.random() * 10);
  const listRes = http.get(
    `${BASE_URL}/products?page=${page}&limit=20`,
    { tags: { name: 'list_products' } },
  );
  check(listRes, { 'list 200': (r) => r.status === 200 });

  // Check cache header
  if (listRes.headers['X-Cache'] === 'HIT') {
    cacheHitRate.add(1);
  } else {
    cacheHitRate.add(0);
  }

  // Scenario 2: Product detail (specific product)
  const productIds = ['product-1', 'product-2', 'product-3', 'product-4', 'product-5'];
  const randomProduct = productIds[Math.floor(Math.random() * productIds.length)];

  const detailRes = http.get(
    `${BASE_URL}/products/${randomProduct}`,
    { tags: { name: 'product_detail' } },
  );
  check(detailRes, { 'detail 200': (r) => r.status === 200 });

  sleep(0.5); // Simulate browsing time
}
```

### 17.5.5 Search Load Test

```js
// k6/search.js

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { COMMON_THRESHOLDS, BASE_URL } from './helpers/config.js';

const searchLatency = new Trend('search_latency');

export const options = {
  scenarios: {
    search_load: {
      executor: 'constant-vus',
      vus: 2000,
      duration: '2m',
    },
  },
  thresholds: {
    ...COMMON_THRESHOLDS,
    search_latency: ['p(95)<300'], // Search should be fast (Elasticsearch cached)
  },
};

const SEARCH_TERMS = [
  'iphone', 'samsung', 'laptop', 'tai nghe', 'giay',
  'ao khoac', 'balo', 'dong ho', 'may anh', 'ban phim',
];

export default function () {
  const term = SEARCH_TERMS[Math.floor(Math.random() * SEARCH_TERMS.length)];

  const start = Date.now();
  const res = http.get(
    `${BASE_URL}/products/search?q=${encodeURIComponent(term)}&page=1&limit=20`,
    { tags: { name: 'search' } },
  );
  searchLatency.add(Date.now() - start);

  check(res, {
    'search 200': (r) => r.status === 200,
    'has results': (r) => r.json('data.items') !== undefined,
  });

  sleep(1);
}
```

### 17.5.6 Performance Baselines

| Endpoint | P50 | P95 | P99 | Throughput |
|----------|-----|-----|-----|------------|
| GET /products (list) | < 20ms | < 50ms | < 100ms | 10k req/s |
| GET /products/:id | < 15ms | < 40ms | < 80ms | 15k req/s |
| GET /products/search | < 50ms | < 200ms | < 500ms | 5k req/s |
| POST /cart/items | < 30ms | < 100ms | < 200ms | 3k req/s |
| POST /checkout | < 100ms | < 500ms | < 1000ms | 1k req/s |
| POST /flash-sale/queue | < 20ms | < 100ms | < 200ms | 10k req/s |
| POST /flash-sale/orders | < 50ms | < 200ms | < 500ms | 5k req/s |

**Lưu ý:** Baselines này dựa trên setup 4 vCPU, 8GB RAM, SSD. Production hardware sẽ khác.

### 17.5.7 Chạy Load Test

```bash
# Local (development)
k6 run k6/flash-sale.js --env BASE_URL=http://localhost:3000/api/v1

# With specific campaign
k6 run k6/flash-sale.js \
  --env BASE_URL=http://staging.flash-sale.com/api/v1 \
  --env CAMPAIGN_ID=real-campaign-id

# Docker (CI)
docker run --rm \
  -v $(pwd)/k6:/scripts \
  --network host \
  grafana/k6 run /scripts/flash-sale.js \
  --env BASE_URL=http://localhost:3000/api/v1

# Output to JSON for analysis
k6 run k6/flash-sale.js --out json=results.json

# Output to InfluxDB + Grafana (recommended cho monitoring)
k6 run k6/flash-sale.js --out influxdb=http://localhost:8086/k6
```

---

## 17.6: CI/CD Pipeline (GitHub Actions)

### WHY — Tại sao cần CI/CD tự động

Manual testing không đáng tin cậy:
- Developer quên chạy test trước khi push
- "Works on my machine" — môi trường khác nhau
- Regression không ai phát hiện cho đến khi user báo bug
- Deploy thủ công dễ sai sót, chậm, không reproducible

CI/CD tự động hóa toàn bộ pipeline: lint → test → build → deploy.

### 17.6.1 CI Pipeline (Pull Request)

```yaml
# .github/workflows/ci.yml

name: CI Pipeline
on:
  pull_request:
    branches: [main, develop]
  push:
    branches: [develop] # Run on develop pushes too

# Cancel in-progress runs for same PR
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

env:
  NODE_VERSION: '20'
  PNPM_VERSION: '8'

jobs:
  # === Job 1: Lint & Type Check (fast, fails first) ===
  lint:
    name: Lint & Type Check
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'npm'

      - run: npm ci

      - name: ESLint
        run: npm run lint

      - name: TypeScript type check
        run: npx tsc --noEmit

      - name: Prisma generate (for type checking)
        run: npx prisma generate
        working-directory: backend

  # === Job 2: Unit Tests (fast, high coverage) ===
  unit-test:
    name: Unit Tests
    runs-on: ubuntu-latest
    needs: lint
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'npm'

      - run: npm ci

      - name: Generate Prisma Client
        run: npx prisma generate
        working-directory: backend

      - name: Run unit tests with coverage
        run: npm run test:unit -- --coverage --ci
        working-directory: backend

      - name: Upload coverage to Codecov
        uses: codecov/codecov-action@v4
        with:
          files: backend/coverage/lcov.info
          flags: unit
          fail_ci_if_error: true

      - name: Check coverage thresholds
        run: npm run test:unit:ci
        working-directory: backend

  # === Job 3: Integration Tests (needs DB + Redis) ===
  integration-test:
    name: Integration Tests
    runs-on: ubuntu-latest
    needs: lint
    timeout-minutes: 15

    services:
      postgres:
        image: postgres:16-alpine
        env:
          POSTGRES_DB: flash_sale_test
          POSTGRES_USER: test
          POSTGRES_PASSWORD: test
        ports:
          - 5432:5432
        options: >-
          --health-cmd pg_isready
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5

      redis:
        image: redis:7-alpine
        ports:
          - 6379:6379
        options: >-
          --health-cmd "redis-cli ping"
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5

    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'npm'

      - run: npm ci

      - name: Run database migrations
        run: npx prisma migrate deploy
        working-directory: backend
        env:
          DATABASE_URL: postgresql://test:test@localhost:5432/flash_sale_test

      - name: Seed test data
        run: npx prisma db seed
        working-directory: backend
        env:
          DATABASE_URL: postgresql://test:test@localhost:5432/flash_sale_test

      - name: Run integration tests
        run: npm run test:integration
        working-directory: backend
        env:
          DATABASE_URL: postgresql://test:test@localhost:5432/flash_sale_test
          REDIS_HOST: localhost
          REDIS_PORT: 6379
          JWT_SECRET: test-jwt-secret-ci
          NODE_ENV: test

  # === Job 4: E2E Tests (full stack) ===
  e2e-test:
    name: E2E Tests
    runs-on: ubuntu-latest
    needs: [unit-test, integration-test]
    timeout-minutes: 20

    steps:
      - uses: actions/checkout@v4

      - name: Start test infrastructure
        run: docker compose -f docker-compose.test.yml up -d --wait
        timeout-minutes: 5

      - uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'npm'

      - run: npm ci

      - name: Wait for services to be ready
        run: |
          npx wait-on http://localhost:3000/api/v1/health --timeout 60000

      - name: Run E2E tests
        run: npm run test:e2e
        working-directory: backend
        env:
          API_URL: http://localhost:3000
          NODE_ENV: test

      - name: Collect test artifacts on failure
        if: failure()
        uses: actions/upload-artifact@v4
        with:
          name: e2e-failure-logs
          path: |
            backend/test/e2e/screenshots/
            backend/test/e2e/logs/

      - name: Stop test infrastructure
        if: always()
        run: docker compose -f docker-compose.test.yml down -v

  # === Job 5: Build Docker Image ===
  build:
    name: Build Docker Image
    runs-on: ubuntu-latest
    needs: e2e-test
    timeout-minutes: 10

    steps:
      - uses: actions/checkout@v4

      - name: Set up Docker Buildx
        uses: docker/setup-buildx-action@v3

      - name: Build backend image
        uses: docker/build-push-action@v5
        with:
          context: ./backend
          push: false
          tags: flash-sale-backend:${{ github.sha }}
          cache-from: type=gha
          cache-to: type=gha,mode=max

      - name: Run Trivy vulnerability scanner
        uses: aquasecurity/trivy-action@master
        with:
          image-ref: flash-sale-backend:${{ github.sha }}
          format: 'sarif'
          output: 'trivy-results.sarif'
          severity: 'CRITICAL,HIGH'

      - name: Upload Trivy scan results
        uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: 'trivy-results.sarif'
```

### 17.6.2 Deploy Pipeline

```yaml
# .github/workflows/deploy.yml

name: Deploy Pipeline
on:
  push:
    branches: [main]

jobs:
  # === Job 1: Security Scan ===
  security-scan:
    name: Security Scan
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4

      - name: Run npm audit
        run: npm audit --audit-level=high
        continue-on-error: false

      - name: Run Snyk security scan
        uses: snyk/actions/node@master
        env:
          SNYK_TOKEN: ${{ secrets.SNYK_TOKEN }}
        with:
          args: --severity-threshold=high

      - name: Check for secrets in code
        uses: trufflesecurity/trufflehog@main
        with:
          extra_args: --only-verified

  # === Job 2: Deploy to Staging ===
  deploy-staging:
    name: Deploy to Staging
    runs-on: ubuntu-latest
    needs: security-scan
    environment: staging
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4

      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v4
        with:
          aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}
          aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
          aws-region: ap-southeast-1

      - name: Login to ECR
        uses: aws-actions/amazon-ecr-login@v2

      - name: Build and push Docker image
        run: |
          docker build -t ${{ secrets.ECR_REGISTRY }}/flash-sale-backend:${{ github.sha }} ./backend
          docker push ${{ secrets.ECR_REGISTRY }}/flash-sale-backend:${{ github.sha }}

      - name: Deploy to staging
        run: ./scripts/deploy.sh staging ${{ github.sha }}

      - name: Wait for deployment to be healthy
        run: |
          for i in $(seq 1 30); do
            STATUS=$(curl -s -o /dev/null -w "%{http_code}" https://staging.flash-sale.com/api/v1/health)
            if [ "$STATUS" = "200" ]; then
              echo "Staging is healthy"
              exit 0
            fi
            echo "Waiting for staging... (attempt $i/30)"
            sleep 10
          done
          echo "Staging health check failed"
          exit 1

  # === Job 3: E2E on Staging ===
  e2e-staging:
    name: E2E Tests on Staging
    runs-on: ubuntu-latest
    needs: deploy-staging
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '20'
          cache: 'npm'

      - run: npm ci

      - name: Run E2E against staging
        run: npm run test:e2e
        working-directory: backend
        env:
          API_URL: https://staging.flash-sale.com
          NODE_ENV: staging

  # === Job 4: Load Test on Staging ===
  load-test-staging:
    name: Load Test on Staging
    runs-on: ubuntu-latest
    needs: e2e-staging
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4

      - name: Run k6 load test
        uses: grafana/k6-action@v0.3.1
        with:
          filename: k6/flash-sale.js
        env:
          BASE_URL: https://staging.flash-sale.com/api/v1
          CAMPAIGN_ID: staging-test-campaign

      - name: Upload k6 results
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: k6-results
          path: k6/results/

  # === Job 5: Deploy to Production ===
  deploy-production:
    name: Deploy to Production
    runs-on: ubuntu-latest
    needs: load-test-staging
    environment: production  # Requires manual approval in GitHub
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4

      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v4
        with:
          aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}
          aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
          aws-region: ap-southeast-1

      - name: Login to ECR
        uses: aws-actions/amazon-ecr-login@v2

      - name: Tag and push production image
        run: |
          docker pull ${{ secrets.ECR_REGISTRY }}/flash-sale-backend:${{ github.sha }}
          docker tag ${{ secrets.ECR_REGISTRY }}/flash-sale-backend:${{ github.sha }} \
            ${{ secrets.ECR_REGISTRY }}/flash-sale-backend:production
          docker push ${{ secrets.ECR_REGISTRY }}/flash-sale-backend:production

      - name: Deploy to production (blue/green)
        run: ./scripts/deploy.sh production ${{ github.sha }}

      - name: Verify production health
        run: |
          for i in $(seq 1 30); do
            STATUS=$(curl -s -o /dev/null -w "%{http_code}" https://flash-sale.com/api/v1/health)
            if [ "$STATUS" = "200" ]; then
              echo "Production is healthy"
              exit 0
            fi
            echo "Waiting for production... (attempt $i/30)"
            sleep 10
          done
          echo "CRITICAL: Production health check failed!"
          exit 1

      - name: Notify team
        if: always()
        uses: slackapi/slack-github-action@v1
        with:
          payload: |
            {
              "text": "Production deploy ${{ job.status }}: ${{ github.sha }}"
            }
        env:
          SLACK_WEBHOOK_URL: ${{ secrets.SLACK_WEBHOOK_URL }}
```

### 17.6.3 Docker Compose cho Test

```yaml
# docker-compose.test.yml

version: '3.8'

services:
  postgres-test:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: flash_sale_test
      POSTGRES_USER: test
      POSTGRES_PASSWORD: test
    ports:
      - '5433:5432'  # Different port to avoid conflict with dev DB
    volumes:
      - postgres-test-data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U test']
      interval: 5s
      timeout: 5s
      retries: 5

  redis-test:
    image: redis:7-alpine
    ports:
      - '6380:6379'  # Different port
    healthcheck:
      test: ['CMD', 'redis-cli', 'ping']
      interval: 5s
      timeout: 5s
      retries: 5

  backend-test:
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: development
    ports:
      - '3001:3000'  # Different port
    environment:
      DATABASE_URL: postgresql://test:test@postgres-test:5432/flash_sale_test
      REDIS_HOST: redis-test
      REDIS_PORT: 6379
      JWT_SECRET: test-jwt-secret-e2e
      NODE_ENV: test
    depends_on:
      postgres-test:
        condition: service_healthy
      redis-test:
        condition: service_healthy
    healthcheck:
      test: ['CMD', 'curl', '-f', 'http://localhost:3000/api/v1/health']
      interval: 10s
      timeout: 5s
      retries: 10

volumes:
  postgres-test-data:
```

---

## 17.7: Test Data Management

### WHY — Tại sao cần quản lý test data cẩn thận

Test data không quản lý → test flaky → developer mất niềm tin vào test suite → bỏ chạy test.

Nguyên tắc:
1. **Deterministic** — cùng test data → cùng kết quả, mọi lúc
2. **Isolated** — mỗi test suite có data riêng, không chia sẻ
3. **Minimal** — chỉ tạo data cần thiết cho test case
4. **Readable** — nhìn vào fixture phải hiểu ngay data gì

### 17.7.1 Fixture Files

#### File: `backend/test/fixtures/users.fixture.ts`

```ts
import * as bcrypt from 'bcrypt';

// Deterministic UUIDs for predictable test data
export const FIXTURES = {
  ADMIN_USER: {
    id: '00000000-0000-4000-a000-000000000001',
    email: 'admin@test.com',
    name: 'Admin User',
    role: 'ADMIN',
    status: 1,
  },
  BUYER_USER: {
    id: '00000000-0000-4000-a000-000000000002',
    email: 'buyer@test.com',
    name: 'Buyer User',
    role: 'USER',
    status: 1,
  },
  SELLER_USER: {
    id: '00000000-0000-4000-a000-000000000003',
    email: 'seller@test.com',
    name: 'Seller User',
    role: 'SELLER',
    status: 1,
  },
  BANNED_USER: {
    id: '00000000-0000-4000-a000-000000000004',
    email: 'banned@test.com',
    name: 'Banned User',
    role: 'USER',
    status: -1,
  },
} as const;

// Pre-hashed password for all test users (Test@123456)
export const HASHED_PASSWORD = '$2b$12$LJ3m4ys3Lk0TSwHRfMKrOeJj.XBWDCWGnZ0RH.V8YXNxqQ4rC1Wy';
export const PLAIN_PASSWORD = 'Test@123456';

export async function seedUsers(prisma: any): Promise<void> {
  for (const user of Object.values(FIXTURES)) {
    await prisma.user.upsert({
      where: { id: user.id },
      update: {},
      create: {
        ...user,
        password: HASHED_PASSWORD,
      },
    });
  }
}
```

#### File: `backend/test/fixtures/products.fixture.ts`

```ts
export const PRODUCT_FIXTURES = {
  SHOP: {
    id: '00000000-0000-4000-b000-000000000001',
    ownerId: '00000000-0000-4000-a000-000000000003', // SELLER_USER
    name: 'Test Shop',
    status: 1,
  },
  PRODUCT_WIDGET: {
    id: '00000000-0000-4000-c000-000000000001',
    shopId: '00000000-0000-4000-b000-000000000001',
    name: 'Test Widget',
    description: 'A wonderful test widget',
    status: 1,
  },
  SKU_DEFAULT: {
    id: '00000000-0000-4000-d000-000000000001',
    productId: '00000000-0000-4000-c000-000000000001',
    name: 'Default',
    price: 100_000,
    stock: 100,
  },
  SKU_PREMIUM: {
    id: '00000000-0000-4000-d000-000000000002',
    productId: '00000000-0000-4000-c000-000000000001',
    name: 'Premium',
    price: 250_000,
    stock: 50,
  },
  ADDRESS: {
    id: '00000000-0000-4000-e000-000000000001',
    userId: '00000000-0000-4000-a000-000000000002', // BUYER_USER
    recipientName: 'Buyer User',
    phone: '0901234567',
    address: '123 Le Loi, Q1, HCMC',
  },
} as const;

export async function seedProducts(prisma: any): Promise<void> {
  await prisma.shop.create({ data: PRODUCT_FIXTURES.SHOP });
  await prisma.product.create({ data: PRODUCT_FIXTURES.PRODUCT_WIDGET });
  await prisma.sku.createMany({
    data: [PRODUCT_FIXTURES.SKU_DEFAULT, PRODUCT_FIXTURES.SKU_PREMIUM],
  });
  await prisma.address.create({ data: PRODUCT_FIXTURES.ADDRESS });
}
```

#### File: `backend/test/fixtures/flash-sale.fixture.ts`

```ts
export const FLASH_SALE_FIXTURES = {
  CAMPAIGN_ACTIVE: {
    id: '00000000-0000-4000-f000-000000000001',
    name: 'Test Flash Sale',
    skuId: '00000000-0000-4000-d000-000000000001',
    flashSalePrice: 50_000, // 50% off regular price
    flashSaleStock: 10,
    maxPerUser: 1,
    startTime: new Date(Date.now() - 3600000),  // started 1 hour ago
    endTime: new Date(Date.now() + 3600000),     // ends in 1 hour
    status: 'ACTIVE',
  },
  CAMPAIGN_UPCOMING: {
    id: '00000000-0000-4000-f000-000000000002',
    name: 'Upcoming Flash Sale',
    skuId: '00000000-0000-4000-d000-000000000002',
    flashSalePrice: 100_000,
    flashSaleStock: 50,
    maxPerUser: 2,
    startTime: new Date(Date.now() + 86400000),  // starts tomorrow
    endTime: new Date(Date.now() + 172800000),   // ends in 2 days
    status: 'UPCOMING',
  },
  CAMPAIGN_ENDED: {
    id: '00000000-0000-4000-f000-000000000003',
    name: 'Ended Flash Sale',
    skuId: '00000000-0000-4000-d000-000000000001',
    flashSalePrice: 30_000,
    flashSaleStock: 0,
    maxPerUser: 1,
    startTime: new Date(Date.now() - 172800000), // started 2 days ago
    endTime: new Date(Date.now() - 86400000),    // ended yesterday
    status: 'ENDED',
  },
} as const;

export async function seedFlashSales(prisma: any): Promise<void> {
  for (const campaign of Object.values(FLASH_SALE_FIXTURES)) {
    await prisma.flashSaleCampaign.create({ data: campaign });
  }
}
```

### 17.7.2 Faker cho Unit Tests

Dùng `@faker-js/faker` để tạo data ngẫu nhiên nhưng có seed cố định cho determinism.

```ts
// test/factories/user.factory.ts

import { faker } from '@faker-js/faker';

// Fixed seed for deterministic test data
faker.seed(12345);

export function buildUser(overrides: Partial<User> = {}): User {
  return {
    id: faker.string.uuid(),
    email: faker.internet.email(),
    name: faker.person.fullName(),
    password: faker.internet.password({ length: 12 }),
    role: 'USER',
    status: 1,
    createdAt: faker.date.past(),
    updatedAt: new Date(),
    ...overrides,
  };
}

export function buildOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: faker.string.uuid(),
    userId: faker.string.uuid(),
    shopId: faker.string.uuid(),
    status: 'PENDING',
    totalAmount: faker.number.int({ min: 10000, max: 10000000 }),
    createdAt: faker.date.recent(),
    ...overrides,
  };
}
```

### 17.7.3 Load Test Data Seeder

Cho load test, cần tạo hàng ngàn test users trước khi chạy k6.

```ts
// scripts/seed-load-test-data.ts

import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();
const TOTAL_USERS = 15000; // More than 10k CCU to account for login failures
const BATCH_SIZE = 500;
const PASSWORD_HASH = bcrypt.hashSync('LoadTest@123', 12);

async function seedLoadTestUsers(): Promise<void> {
  console.log(`Seeding ${TOTAL_USERS} load test users...`);

  for (let batch = 0; batch < Math.ceil(TOTAL_USERS / BATCH_SIZE); batch++) {
    const users = Array.from({ length: BATCH_SIZE }, (_, i) => {
      const userId = batch * BATCH_SIZE + i + 1;
      return {
        id: `loadtest-user-${userId}`,
        email: `loadtest-user-${userId}@test.com`,
        password: PASSWORD_HASH,
        name: `Load Test User ${userId}`,
        role: 'USER',
        status: 1,
      };
    });

    await prisma.user.createMany({
      data: users,
      skipDuplicates: true,
    });

    // Create addresses for each user
    const addresses = users.map((u) => ({
      id: `loadtest-addr-${u.id}`,
      userId: u.id,
      recipientName: u.name,
      phone: '0900000000',
      address: '123 Load Test Street',
    }));

    await prisma.address.createMany({
      data: addresses,
      skipDuplicates: true,
    });

    console.log(`  Batch ${batch + 1}/${Math.ceil(TOTAL_USERS / BATCH_SIZE)} done`);
  }

  console.log('Load test users seeded successfully');
}

seedLoadTestUsers()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
```

---

## Pitfalls — Những sai lầm phổ biến

### Sai lầm 1: Mock tất cả trong Unit Tests

**SAI:**
```ts
// Mock Prisma → test pass → nhưng thực tế query SQL hoàn toàn sai
prisma.user.findMany.mockResolvedValue([user1, user2]);
const result = await service.getUsers({ role: 'ADMIN' });
expect(result).toHaveLength(2); // Test pass nhưng WHERE clause sai
```

**ĐÚNG:** Unit test mock dependencies, nhưng integration test dùng real DB để verify queries.

### Sai lầm 2: E2E Tests chia sẻ State

**SAI:**
```ts
// Test 1 tạo user
it('creates user', async () => { /* ... */ });
// Test 2 phụ thuộc vào user từ test 1
it('user can login', async () => { /* dùng user từ test 1 → FLAKY */ });
```

**ĐÚNG:** Mỗi test tự setup data riêng hoặc dùng `beforeEach` reset.

### Sai lầm 3: Load Test trên Production

**SAI:**
```bash
k6 run flash-sale.js --env BASE_URL=https://production.flash-sale.com
# → Users thật bị ảnh hưởng, DB full, hệ thống chậm
```

**ĐÚNG:** Luôn chạy load test trên staging/dedicated environment.

### Sai lầm 4: Bỏ E2E trên CI vì "chậm quá"

**SAI:**
```yaml
# "E2E takes 10 minutes, skip it"
# e2e-test:
#   ... (commented out)
```

**ĐÚNG:** Tối ưu E2E test speed (parallel, shared setup), không bỏ qua.

### Sai lầm 5: Coverage 100% giả tạo

**SAI:**
```ts
it('should work', () => {
  const result = service.doSomething();
  expect(true).toBe(true); // Coverage 100% nhưng KHÔNG assert gì cả
});
```

**ĐÚNG:** Mỗi test phải có meaningful assertions kiểm tra behavior thực sự.

### Sai lầm 6: Test Implementation thay vì Behavior

**SAI:**
```ts
it('calls prisma.user.findUnique', async () => {
  await service.getUser('id-1');
  expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: 'id-1' } });
  // Refactor internal query → test FAIL dù behavior ĐÚNG
});
```

**ĐÚNG:**
```ts
it('returns user by ID', async () => {
  prisma.user.findUnique.mockResolvedValue(mockUser);
  const result = await service.getUser('id-1');
  expect(result.id).toBe('id-1');
  expect(result.email).toBe(mockUser.email);
  // Test behavior, không test implementation detail
});
```

### Sai lầm 7: Không test error paths

**SAI:** Chỉ test happy path → lỗi production đều ở error paths.

**ĐÚNG:** Test cả:
- Input validation errors
- Not found errors
- Permission denied errors
- Database constraint violations
- Network timeouts
- Race conditions

---

## Interview HOT Questions

### Q1: Test Pyramid vs Ice Cream Cone — khác nhau thế nào?

**Trả lời:**

Test Pyramid (đúng): nhiều unit tests (nhanh, rẻ) ở đáy, ít E2E (chậm, đắt) ở đỉnh.
Ice Cream Cone (sai): nhiều E2E/manual tests, ít unit tests.

Hậu quả Ice Cream Cone:
- CI chạy 1 tiếng thay vì 10 phút
- Test flaky liên tục → dev bỏ qua test failures
- Debug khó → E2E fail không biết lỗi ở layer nào
- Refactoring sợ → không ai dám thay đổi code

Pyramid cho phép fast feedback loop: unit test fail trong 2 giây, biết ngay function nào lỗi.

### Q2: Mock vs Stub vs Spy — khác nhau thế nào?

**Trả lời:**

- **Stub**: Trả về giá trị cố định, không verify. Dùng khi cần dependency trả về data cụ thể.
  ```ts
  prisma.user.findUnique.mockResolvedValue(fakeUser); // stub
  ```

- **Mock**: Stub + verify lời gọi. Dùng khi cần kiểm tra interaction.
  ```ts
  expect(emailService.send).toHaveBeenCalledWith('buyer@test.com', expect.any(String)); // mock
  ```

- **Spy**: Giữ implementation gốc + ghi nhận lời gọi. Dùng khi cần biết function có được gọi không mà vẫn chạy code thật.
  ```ts
  const spy = jest.spyOn(logger, 'error'); // spy — logger.error vẫn chạy thật
  ```

Nguyên tắc: dùng Stub khi có thể, Mock khi cần verify interaction, Spy khi cần cả hai.

### Q3: Flaky test xử lý thế nào?

**Trả lời:**

Flaky test = test lúc pass lúc fail mà không thay đổi code. Nguyên nhân phổ biến:

1. **Shared state** → Fix: mỗi test tự setup/teardown
2. **Timing dependency** → Fix: dùng waitFor/polling thay vì sleep
3. **Random data** → Fix: dùng faker với seed cố định
4. **Network dependency** → Fix: mock external services
5. **Test order dependency** → Fix: chạy random order (`--randomize`)

Quy trình xử lý:
1. Quarantine flaky test (mark as `it.skip` tạm thời)
2. Reproduce locally (chạy 100 lần với `--repeat`)
3. Tìm root cause (thường là shared state hoặc timing)
4. Fix và verify (chạy 100 lần phải 100% pass)
5. Un-quarantine

### Q4: Load test khác Stress test khác Soak test?

**Trả lời:**

| Loại | Mục đích | Traffic pattern | Thời gian |
|------|----------|-----------------|-----------|
| **Load test** | Verify expected load | Normal → peak → normal | 5-15 phút |
| **Stress test** | Tìm breaking point | Tăng liên tục đến khi hệ thống sập | 15-30 phút |
| **Soak test** | Tìm memory/connection leak | Sustained moderate load | 2-8 tiếng |
| **Spike test** | Xử lý traffic đột ngột | Flat → spike → flat | 5-10 phút |

Flash Sale cần cả 4:
- **Load test**: verify 10k CCU
- **Stress test**: tìm limit — 20k? 50k?
- **Soak test**: chạy 4 tiếng liên tục xem có leak không
- **Spike test**: 0 → 10k trong 5 giây (mô phỏng flash sale bắt đầu)

### Q5: Coverage % có ý nghĩa thực sự không?

**Trả lời:**

Coverage cao **KHÔNG đảm bảo** code đúng. Ví dụ: coverage 100% nhưng mọi test chỉ assert `expect(true).toBe(true)`.

Coverage thấp **ĐẢM BẢO** có code chưa được test — đó là rủi ro.

Cách đúng:
- Đặt coverage threshold làm **minimum requirement** (ví dụ: 80%)
- Kết hợp với **mutation testing** (thay đổi code, test phải fail)
- Focus coverage 100% cho **critical paths** (payment, auth, order)
- Chấp nhận 70-80% cho **non-critical** (logging, metrics, admin UI)

Coverage là necessary nhưng not sufficient — cần kết hợp với meaningful assertions.

### Q6: Tại sao test phải deterministic?

**Trả lời:**

Test non-deterministic (chạy 10 lần, 9 lần pass, 1 lần fail) = **KHÔNG CÓ GIÁ TRỊ**.
Khi test fail, developer không biết là bug thật hay flaky → mất tin tưởng → bỏ qua test failures.

Nguồn non-determinism phổ biến:
- `Date.now()` → Fix: inject clock, dùng `jest.useFakeTimers()`
- `Math.random()` → Fix: dùng faker với seed cố định
- Database auto-increment IDs → Fix: dùng deterministic UUIDs
- Network latency → Fix: mock external calls
- Test execution order → Fix: mỗi test independent

### Q7: Tại sao Payment service cần coverage 100%?

**Trả lời:**

Payment service liên quan trực tiếp đến **tiền thật** của users. Mọi bug ở đây đều có hậu quả tài chính:

- Trừ tiền nhưng không tạo order → user mất tiền
- Tạo order nhưng không trừ tiền → business mất tiền
- Double charge → user mất tiền + business bị chargeback
- Refund sai số tiền → thiệt hại tài chính

100% coverage + meaningful assertions = minimized risk. Kết hợp với:
- Integration test với real DB (verify transaction atomicity)
- E2E test (full payment flow)
- Load test (verify no double charge dưới concurrent requests)

### Q8: Testcontainers vs shared test DB?

**Trả lời:**

| | Testcontainers | Shared test DB |
|--|----------------|----------------|
| Isolation | Mỗi test suite có DB riêng | Chia sẻ, cần truncate giữa tests |
| Setup speed | Chậm hơn (start container) | Nhanh hơn (DB đã sẵn) |
| Reproducibility | 100% — container identical everywhere | Phụ thuộc state của shared DB |
| CI compatibility | Cần Docker-in-Docker | Chỉ cần DB service |
| Parallel tests | Mỗi worker có DB riêng | Cần schema isolation |

Khuyến nghị: **Testcontainers cho local dev**, **Docker Compose services cho CI** (nhanh hơn).

---

## Danh sách file cần tạo/sửa

| File | Hành động | Mục đích |
|------|-----------|----------|
| `backend/jest.config.ts` | SỬA | Thêm coverage thresholds, module paths |
| `backend/jest-integration.config.ts` | TẠO MỚI | Config cho integration tests |
| `backend/jest-e2e.config.ts` | TẠO MỚI | Config cho E2E tests |
| `backend/test/setup.ts` | TẠO MỚI | Global test setup (testcontainers) |
| `backend/test/teardown.ts` | TẠO MỚI | Global test teardown |
| `backend/test/test-utils.ts` | TẠO MỚI | Shared test utilities |
| `backend/test/jest-setup.ts` | TẠO MỚI | Jest setup file |
| `backend/test/integration/` | TẠO MỚI | Integration test directory |
| `backend/test/e2e/` | TẠO MỚI | E2E test directory |
| `backend/test/fixtures/users.fixture.ts` | TẠO MỚI | User test fixtures |
| `backend/test/fixtures/products.fixture.ts` | TẠO MỚI | Product test fixtures |
| `backend/test/fixtures/flash-sale.fixture.ts` | TẠO MỚI | Flash sale test fixtures |
| `backend/test/factories/user.factory.ts` | TẠO MỚI | User factory (faker) |
| `k6/flash-sale.js` | TẠO MỚI | Flash sale load test |
| `k6/checkout.js` | TẠO MỚI | Checkout load test |
| `k6/listing.js` | TẠO MỚI | Product listing load test |
| `k6/search.js` | TẠO MỚI | Search load test |
| `k6/helpers/config.js` | TẠO MỚI | Shared k6 config |
| `k6/helpers/auth.js` | TẠO MỚI | k6 auth helper |
| `.github/workflows/ci.yml` | TẠO MỚI | CI pipeline |
| `.github/workflows/deploy.yml` | TẠO MỚI | Deploy pipeline |
| `docker-compose.test.yml` | TẠO MỚI | Test infrastructure |
| `scripts/seed-load-test-data.ts` | TẠO MỚI | Load test data seeder |
| `backend/package.json` | SỬA | Thêm test scripts |

---

## Thứ tự triển khai

1. **Setup Jest configs** (jest.config.ts, jest-e2e.config.ts, jest-integration.config.ts)
2. **Viết unit tests** cho critical modules: auth → payment → order → flash-sale
3. **Setup test infrastructure** (testcontainers, fixtures, test-utils)
4. **Viết integration tests** cho: order oversell → payment transaction → flash sale race condition
5. **Viết E2E tests** cho 5 critical flows
6. **Setup k6** và viết load test scripts
7. **Setup CI/CD** (GitHub Actions workflows)
8. **Chạy load test** trên staging và tune baselines
9. **Monitor** — thiết lập alerting cho khi tests fail trên CI

---

## Checklist hoàn thành Phase 17

- [ ] Jest config với coverage thresholds
- [ ] Unit tests cho AuthService (100% coverage)
- [ ] Unit tests cho PaymentService (100% coverage)
- [ ] Unit tests cho OrderService + OrderStateMachine (100% coverage)
- [ ] Unit tests cho Guards (100% coverage)
- [ ] Unit tests cho DiscountCalculator, CartService, ProductService (90%+)
- [ ] Integration test: order creation + stock decrement atomic
- [ ] Integration test: flash sale zero oversell (100 concurrent)
- [ ] Integration test: payment + order in single transaction
- [ ] E2E: Buyer happy path
- [ ] E2E: Seller flow
- [ ] E2E: Flash sale flow
- [ ] E2E: Refund flow
- [ ] E2E: Voucher flow
- [ ] k6: Flash sale 10k CCU — zero oversell
- [ ] k6: Normal checkout 1k concurrent
- [ ] k6: Product listing 5k concurrent
- [ ] k6: Search 2k concurrent
- [ ] CI pipeline (GitHub Actions): lint → unit → integration → E2E → build
- [ ] Deploy pipeline: security scan → staging → E2E staging → load test → production
- [ ] docker-compose.test.yml hoạt động
- [ ] Test data fixtures + seeders
- [ ] Load test data seeder (15k users)
- [ ] All unit test coverage thresholds met
- [ ] All load test thresholds met (P95 < 500ms, zero oversell)
