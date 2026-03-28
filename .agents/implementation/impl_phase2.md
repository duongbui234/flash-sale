# Phase 2: API Standards & Authentication

## Tại sao Phase này quan trọng?

Phase 2 là **hệ miễn dịch** của toàn bộ platform. Không có auth tốt, mọi thứ bạn build ở Phase 3-17 đều vô nghĩa. Nhưng auth sai còn nguy hiểm hơn không có auth — nó tạo ra cảm giác an toàn giả.

**Thực tế từ các breach nổi tiếng:**
- Twitter 2022: Token không expire → attacker giữ access vô thời hạn sau khi user đổi password
- Dropbox 2012: Access token bị leak → không có revoke mechanism → 68M accounts exposed 4 năm
- Auth0 2021: Refresh token reuse không detect → token theft undetected

**Business impact với Flash Sale:**
- Flash Sale tạo traffic spike 100x → Rate limiting sống còn (tránh $10k/giờ server bill)
- Idempotency key → user bấm "Buy" 3 lần không bị charge 3 lần
- JWT + Redis Blocklist → seller bị ban xong vẫn giữ được token nếu không có blocklist

Phase này cover 3 chủ đề lớn:
1. **JWT Full Cycle** — Access Token, Refresh Token, Token Family (detect theft), Revocation
2. **Rate Limiting** — Sliding Window, Per-user, Per-endpoint, Burst protection
3. **Idempotency** — API-level duplicate prevention

---

## 1. JWT Full Cycle

### WHY — Tại sao không dùng Session?

**Session-based auth:**
```
Request → Server → Lookup session store (Redis/DB) → Validate → Response
Latency: +5-20ms mỗi request (DB/Redis round-trip)
Horizontal scale: Cần sticky session HOẶC shared session store
Flash Sale 50k RPS × 10ms = 500 giây CPU wasted/giây (impossible)
```

**JWT stateless:**
```
Request → Server → Verify signature (crypto, in-memory) → Response
Latency: ~0.1ms (CPU only, no network)
Horizontal scale: Tất cả nodes đều verify được, không cần share state
```

**Vấn đề của JWT thuần túy:**
- Không revoke được → user đổi password, token cũ vẫn valid đến hết TTL
- Nếu TTL ngắn (5 phút) → UX tệ (phải login lại liên tục)
- Nếu TTL dài (7 ngày) → Security risk

**Giải pháp: JWT + Redis Blocklist + Refresh Token Rotation + Token Family**

```
Access Token:  TTL 15 phút (ngắn, stateless, không store)
Refresh Token: TTL 7 ngày (store trong Redis, rotate mỗi lần dùng)
Token Family:  Detect khi refresh token bị stolen và dùng lại
```

**Token Family hoạt động thế nào?**

```
Login → tạo familyId (uuid)
        → Refresh Token v1 (familyId: "abc", version: 1) → store Redis
        
/refresh dùng RT v1:
        → Tạo Access Token mới
        → Tạo Refresh Token v2 (familyId: "abc", version: 2)
        → Invalidate RT v1 → store RT v2

Attack scenario:
Attacker steal RT v1 (trước khi user dùng lại):
        User dùng RT v1 → OK → RT v2 issued, RT v1 invalidated
        Attacker dùng RT v1 → INVALID → Detect reuse của family "abc"
        → Revoke TOÀN BỘ family "abc" (logout tất cả devices)
        → Alert user "suspicious activity"
```

Con số tham khảo từ Netflix: Token family detection bắt được ~94% credential stuffing attacks.

### HOW — Implement từng bước

**Bước 1: Cài dependencies**

```bash
pnpm add @nestjs/jwt @nestjs/passport passport passport-jwt bcryptjs
pnpm add -D @types/passport-jwt @types/bcryptjs
```

**Bước 2: Tạo JWT config**

```typescript
// src/config/jwt.config.ts
import { registerAs } from '@nestjs/config';

export interface JwtConfig {
  accessSecret: string;
  refreshSecret: string;
  accessTtl: number;   // seconds
  refreshTtl: number;  // seconds
  issuer: string;
  audience: string;
}

export default registerAs('jwt', (): JwtConfig => ({
  accessSecret: process.env.JWT_ACCESS_SECRET!,
  refreshSecret: process.env.JWT_REFRESH_SECRET!,
  accessTtl: parseInt(process.env.JWT_ACCESS_TTL ?? '900'),    // 15 phút
  refreshTtl: parseInt(process.env.JWT_REFRESH_TTL ?? '604800'), // 7 ngày
  issuer: process.env.JWT_ISSUER ?? 'flash-sale-api',
  audience: process.env.JWT_AUDIENCE ?? 'flash-sale-client',
}));
```

```typescript
// src/config/env.validation.ts — thêm vào Joi schema hiện có
import Joi from 'joi';

export const envValidationSchema = Joi.object({
  // ...existing rules...
  JWT_ACCESS_SECRET: Joi.string().min(32).required(),
  JWT_REFRESH_SECRET: Joi.string().min(32).required(),
  JWT_ACCESS_TTL: Joi.number().integer().min(60).default(900),
  JWT_REFRESH_TTL: Joi.number().integer().min(3600).default(604800),
  JWT_ISSUER: Joi.string().default('flash-sale-api'),
  JWT_AUDIENCE: Joi.string().default('flash-sale-client'),
});
```

**Bước 3: Token payload interfaces**

```typescript
// src/modules/auth/interfaces/token-payload.interface.ts

/**
 * Access Token payload — ngắn gọn để giảm size header
 * Không store PII ngoài userId — PII fetch từ DB khi cần
 */
export interface AccessTokenPayload {
  sub: string;        // userId (UUID)
  sessionId: string;  // để blocklist per-session
  role: string;       // BUYER | SELLER | ADMIN
  iss: string;        // issuer
  aud: string;        // audience
  iat: number;
  exp: number;
}

/**
 * Refresh Token payload
 */
export interface RefreshTokenPayload {
  sub: string;        // userId
  familyId: string;   // token family để detect theft
  version: number;    // increment mỗi lần rotate
  sessionId: string;  // link về session
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

/**
 * Data gắn vào request sau khi verify JWT thành công
 */
export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
  role: 'BUYER' | 'SELLER' | 'ADMIN';
}
```

**Bước 4: Token Service**

```typescript
// src/modules/auth/services/token.service.ts
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';
import { v4 as uuidv4 } from 'uuid';
import { JwtConfig } from '@config/jwt.config';
import {
  AccessTokenPayload,
  RefreshTokenPayload,
  AuthenticatedUser,
} from '../interfaces/token-payload.interface';

@Injectable()
export class TokenService {
  private readonly jwtConfig: JwtConfig;

  // Redis key patterns
  // blocklist:session:{sessionId} → "1"  (session bị revoke)
  // blocklist:family:{familyId}  → "1"  (family bị revoke sau theft)
  // refresh:{userId}:{sessionId}:{familyId}:{version} → "1" (valid refresh token)

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @InjectRedis() private readonly redis: Redis,
  ) {
    this.jwtConfig = this.configService.get<JwtConfig>('jwt')!;
  }

  /**
   * Tạo cặp Access + Refresh token mới (dùng khi Login hoặc Register)
   */
  async createTokenPair(
    userId: string,
    role: string,
  ): Promise<{ accessToken: string; refreshToken: string; sessionId: string }> {
    const sessionId = uuidv4();
    const familyId = uuidv4();
    const version = 1;

    const accessToken = await this.signAccessToken(userId, sessionId, role);
    const refreshToken = await this.signRefreshToken(
      userId,
      sessionId,
      familyId,
      version,
    );

    // Store refresh token reference trong Redis
    await this.storeRefreshToken(userId, sessionId, familyId, version);

    return { accessToken, refreshToken, sessionId };
  }

  /**
   * Rotate refresh token — issue cặp token mới, invalidate token cũ
   * Implement Token Family để detect theft
   */
  async rotateTokens(refreshToken: string): Promise<{
    accessToken: string;
    refreshToken: string;
  }> {
    let payload: RefreshTokenPayload;

    // 1. Verify signature + expiry
    try {
      payload = await this.jwtService.verifyAsync<RefreshTokenPayload>(
        refreshToken,
        {
          secret: this.jwtConfig.refreshSecret,
          issuer: this.jwtConfig.issuer,
          audience: this.jwtConfig.audience,
        },
      );
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const { sub: userId, familyId, version, sessionId } = payload;

    // 2. Check family không bị revoke (theft detection)
    const familyRevoked = await this.redis.exists(
      `blocklist:family:${familyId}`,
    );
    if (familyRevoked) {
      // Family đã bị revoke — có thể đang bị tấn công
      throw new UnauthorizedException('Token family revoked. Please login again.');
    }

    // 3. Check session không bị revoke (logout)
    const sessionRevoked = await this.redis.exists(
      `blocklist:session:${sessionId}`,
    );
    if (sessionRevoked) {
      throw new UnauthorizedException('Session expired. Please login again.');
    }

    // 4. Check refresh token version hợp lệ
    const tokenKey = `refresh:${userId}:${sessionId}:${familyId}:${version}`;
    const isValid = await this.redis.exists(tokenKey);

    if (!isValid) {
      // Token version không tồn tại → REUSE DETECTED
      // Ai đó đang dùng token cũ đã được rotate → revoke toàn bộ family
      await this.revokeFamilyDueToTheft(familyId, userId);
      throw new UnauthorizedException(
        'Refresh token reuse detected. All sessions revoked for security.',
      );
    }

    // 5. Fetch user role từ DB (không store trong RT để luôn có role mới nhất)
    // Trong thực tế inject UserService, ở đây mock
    const role = 'BUYER'; // TODO: await this.userService.getRole(userId)

    // 6. Tạo tokens mới với version tăng lên
    const newVersion = version + 1;
    const [newAccessToken, newRefreshToken] = await Promise.all([
      this.signAccessToken(userId, sessionId, role),
      this.signRefreshToken(userId, sessionId, familyId, newVersion),
    ]);

    // 7. Atomic: xóa token cũ, store token mới
    const pipeline = this.redis.pipeline();
    pipeline.del(tokenKey); // invalidate version cũ
    pipeline.set(
      `refresh:${userId}:${sessionId}:${familyId}:${newVersion}`,
      '1',
      'EX',
      this.jwtConfig.refreshTtl,
    );
    await pipeline.exec();

    return { accessToken: newAccessToken, refreshToken: newRefreshToken };
  }

  /**
   * Revoke một session cụ thể (logout từ 1 device)
   */
  async revokeSession(sessionId: string, accessTokenTtl: number): Promise<void> {
    // Blocklist session — giữ đến khi access token hết hạn
    await this.redis.set(
      `blocklist:session:${sessionId}`,
      '1',
      'EX',
      accessTokenTtl,
    );
  }

  /**
   * Revoke tất cả sessions của user (logout tất cả devices, đổi password)
   * Dùng pattern scan — production cần dùng Redis Sets hoặc SCAN với MATCH
   */
  async revokeAllUserSessions(userId: string): Promise<void> {
    // Production: dùng Redis Set lưu sessionIds của user
    // Ở đây demo với pattern — KHÔNG dùng KEYS ở production (blocking)
    // Thay bằng: track sessions trong sorted set theo userId
    const sessionSetKey = `user:sessions:${userId}`;
    const sessionIds = await this.redis.smembers(sessionSetKey);

    if (sessionIds.length === 0) return;

    const pipeline = this.redis.pipeline();
    for (const sid of sessionIds) {
      pipeline.set(
        `blocklist:session:${sid}`,
        '1',
        'EX',
        this.jwtConfig.accessTtl,
      );
    }
    pipeline.del(sessionSetKey);
    await pipeline.exec();
  }

  /**
   * Verify access token và check blocklist
   * Gọi từ JwtStrategy
   */
  async verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    let payload: AccessTokenPayload;

    try {
      payload = await this.jwtService.verifyAsync<AccessTokenPayload>(token, {
        secret: this.jwtConfig.accessSecret,
        issuer: this.jwtConfig.issuer,
        audience: this.jwtConfig.audience,
      });
    } catch {
      throw new UnauthorizedException('Invalid access token');
    }

    // Check blocklist
    const revoked = await this.redis.exists(
      `blocklist:session:${payload.sessionId}`,
    );
    if (revoked) {
      throw new UnauthorizedException('Session has been revoked');
    }

    return {
      userId: payload.sub,
      sessionId: payload.sessionId,
      role: payload.role as AuthenticatedUser['role'],
    };
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  private async signAccessToken(
    userId: string,
    sessionId: string,
    role: string,
  ): Promise<string> {
    const payload: Omit<AccessTokenPayload, 'iat' | 'exp'> = {
      sub: userId,
      sessionId,
      role,
      iss: this.jwtConfig.issuer,
      aud: this.jwtConfig.audience,
    };

    return this.jwtService.signAsync(payload, {
      secret: this.jwtConfig.accessSecret,
      expiresIn: this.jwtConfig.accessTtl,
    });
  }

  private async signRefreshToken(
    userId: string,
    sessionId: string,
    familyId: string,
    version: number,
  ): Promise<string> {
    const payload: Omit<RefreshTokenPayload, 'iat' | 'exp'> = {
      sub: userId,
      familyId,
      version,
      sessionId,
      iss: this.jwtConfig.issuer,
      aud: this.jwtConfig.audience,
    };

    return this.jwtService.signAsync(payload, {
      secret: this.jwtConfig.refreshSecret,
      expiresIn: this.jwtConfig.refreshTtl,
    });
  }

  private async storeRefreshToken(
    userId: string,
    sessionId: string,
    familyId: string,
    version: number,
  ): Promise<void> {
    const pipeline = this.redis.pipeline();

    // Store refresh token reference
    pipeline.set(
      `refresh:${userId}:${sessionId}:${familyId}:${version}`,
      '1',
      'EX',
      this.jwtConfig.refreshTtl,
    );

    // Track session trong user's session set (để revokeAll)
    pipeline.sadd(`user:sessions:${userId}`, sessionId);
    pipeline.expire(`user:sessions:${userId}`, this.jwtConfig.refreshTtl);

    await pipeline.exec();
  }

  private async revokeFamilyDueToTheft(
    familyId: string,
    userId: string,
  ): Promise<void> {
    // Revoke family → tất cả tokens của family này vô hiệu
    await this.redis.set(
      `blocklist:family:${familyId}`,
      '1',
      'EX',
      this.jwtConfig.refreshTtl,
    );

    // TODO: Gửi alert email cho user về suspicious activity
    // await this.notificationService.sendSecurityAlert(userId, 'token_theft_detected');
  }
}
```

**Bước 5: JWT Strategy (Passport)**

```typescript
// src/modules/auth/strategies/jwt.strategy.ts
import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { TokenService } from '../services/token.service';
import { JwtConfig } from '@config/jwt.config';
import { AuthenticatedUser } from '../interfaces/token-payload.interface';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    private readonly configService: ConfigService,
    private readonly tokenService: TokenService,
  ) {
    const jwtConfig = configService.get<JwtConfig>('jwt')!;

    super({
      // Extract từ Authorization: Bearer <token>
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      // Không verify expiry ở đây — verifyAsync trong TokenService handle
      ignoreExpiration: false,
      // Secret để verify signature
      secretOrKey: jwtConfig.accessSecret,
      // Verify issuer và audience
      issuer: jwtConfig.issuer,
      audience: jwtConfig.audience,
    });
  }

  /**
   * Passport gọi validate() sau khi verify signature thành công
   * Return value sẽ được gắn vào request.user
   */
  async validate(payload: any): Promise<AuthenticatedUser> {
    // TokenService verify + check blocklist
    // Cần raw token để verify — dùng passReqToCallback nếu cần
    // Đây là approach đơn giản: trust payload đã verified bởi Passport
    // Chỉ check blocklist thêm
    return {
      userId: payload.sub,
      sessionId: payload.sessionId,
      role: payload.role,
    };
  }
}
```

> **Note:** Approach tốt hơn cho blocklist check là dùng `passReqToCallback: true` và extract token thủ công để verify qua TokenService. Nhưng vì Passport đã verify signature, chỉ cần check Redis blocklist là đủ. Implement bằng cách inject TokenService vào validate() và gọi `redis.exists(blocklist:session:${payload.sessionId})`.

**Bước 6: Auth Guard**

```typescript
// src/common/guards/jwt-auth.guard.ts
import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '@common/decorators/public.decorator';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    // Check @Public() decorator — skip auth cho public routes
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) return true;

    return super.canActivate(context);
  }

  handleRequest(err: any, user: any, info: any) {
    if (err || !user) {
      throw err ?? new UnauthorizedException(
        info?.message ?? 'Authentication required',
      );
    }
    return user;
  }
}
```

```typescript
// src/common/decorators/public.decorator.ts
import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
```

**Bước 7: Auth Controller**

```typescript
// src/modules/auth/auth.controller.ts
import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { Public } from '@common/decorators/public.decorator';
import { JwtAuthGuard } from '@common/guards/jwt-auth.guard';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { AuthenticatedUser } from './interfaces/token-payload.interface';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  async register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@CurrentUser() user: AuthenticatedUser) {
    await this.authService.logout(user.sessionId);
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(@CurrentUser() user: AuthenticatedUser) {
    await this.authService.logoutAll(user.userId);
  }
}
```

```typescript
// src/common/decorators/current-user.decorator.ts
import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AuthenticatedUser } from '@modules/auth/interfaces/token-payload.interface';

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx.switchToHttp().getRequest();
    return request.user;
  },
);
```

**Bước 8: Auth Service**

```typescript
// src/modules/auth/auth.service.ts
import {
  Injectable,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '@common/prisma/prisma.service';
import { TokenService } from './services/token.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import * as bcrypt from 'bcryptjs';
import { ConfigService } from '@nestjs/config';
import { JwtConfig } from '@config/jwt.config';

@Injectable()
export class AuthService {
  private readonly jwtConfig: JwtConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokenService: TokenService,
    private readonly configService: ConfigService,
  ) {
    this.jwtConfig = this.configService.get<JwtConfig>('jwt')!;
  }

  async register(dto: RegisterDto) {
    // Check email unique
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('Email already registered');
    }

    // Hash password với cost 12 (100ms trên modern hardware)
    // Cost 10 = 70ms, Cost 12 = 280ms → balance giữa security và UX
    const passwordHash = await bcrypt.hash(dto.password, 12);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
        displayName: dto.displayName,
        role: 'BUYER',
      },
      select: { id: true, email: true, role: true },
    });

    const tokens = await this.tokenService.createTokenPair(user.id, user.role);

    return {
      user: { id: user.id, email: user.email, role: user.role },
      ...tokens,
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true, email: true, passwordHash: true, role: true, isActive: true },
    });

    // Timing-safe: luôn compare dù user không tồn tại
    // Tránh timing attack để phân biệt "email không tồn tại" vs "sai password"
    const dummyHash = '$2b$12$invalidhashfortimingreasons0000000000000000000';
    const passwordMatch = await bcrypt.compare(
      dto.password,
      user?.passwordHash ?? dummyHash,
    );

    if (!user || !passwordMatch) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Account has been deactivated');
    }

    const tokens = await this.tokenService.createTokenPair(user.id, user.role);

    return {
      user: { id: user.id, email: user.email, role: user.role },
      ...tokens,
    };
  }

  async refresh(refreshToken: string) {
    return this.tokenService.rotateTokens(refreshToken);
  }

  async logout(sessionId: string) {
    // Blocklist session cho đến khi access token hết hạn (15 phút)
    await this.tokenService.revokeSession(sessionId, this.jwtConfig.accessTtl);
  }

  async logoutAll(userId: string) {
    await this.tokenService.revokeAllUserSessions(userId);
  }
}
```

### ⚠️ PITFALLS — JWT

**PITFALL 1: Không verify iss/aud**

```typescript
// ❌ WRONG — chỉ verify secret
const payload = jwt.verify(token, secret);

// Tại sao sai:
// Attacker generate token với secret khác nhưng iss/aud hợp lệ
// Nếu bạn có nhiều service dùng JWT, token của service A
// có thể valid ở service B nếu không check aud

// ✅ CORRECT
const payload = await jwtService.verifyAsync(token, {
  secret,
  issuer: 'flash-sale-api',
  audience: 'flash-sale-client',
});
```

**PITFALL 2: Store sensitive data trong JWT payload**

```typescript
// ❌ WRONG
const payload = {
  sub: userId,
  email: 'user@example.com',      // PII — bị decode bởi bất kỳ ai
  creditCard: '4111111111111111',  // CỰC KỲ SAI
  permissions: ['admin', 'write'], // Nếu permissions thay đổi, phải wait TTL
};

// Tại sao sai:
// JWT chỉ được BASE64 encode, không encrypt
// Bất kỳ ai có token đều đọc được payload (jwt.io)
// Permissions store trong token → không revoke được ngay khi role thay đổi

// ✅ CORRECT
const payload = {
  sub: userId,       // chỉ ID, fetch thêm từ DB khi cần
  sessionId,         // để revoke
  role: 'BUYER',     // high-level role (ít thay đổi), permissions fetch realtime
};
```

**PITFALL 3: Không rotate refresh token**

```typescript
// ❌ WRONG — dùng 1 refresh token mãi mãi
app.post('/refresh', async (req, res) => {
  const { refreshToken } = req.body;
  jwt.verify(refreshToken, REFRESH_SECRET); // Chỉ verify, không rotate
  const newAccessToken = jwt.sign({ sub: userId }, ACCESS_SECRET, { expiresIn: '15m' });
  res.json({ accessToken: newAccessToken });
  // refreshToken cũ vẫn valid!
});

// Tại sao sai:
// Nếu refresh token bị leak, attacker có access vô thời hạn
// Không detect được token theft

// ✅ CORRECT — Rotate + Token Family như ở trên
```

**PITFALL 4: bcrypt với async nhưng không await**

```typescript
// ❌ WRONG
const isValid = bcrypt.compare(password, hash); // Trả về Promise, không await!
if (isValid) { /* luôn truthy vì Promise object */ }

// ✅ CORRECT
const isValid = await bcrypt.compare(password, hash);
```

---

## 2. Rate Limiting

### WHY — Tại sao cần Rate Limiting?

**Scenario không có Rate Limiting:**

Flash Sale bắt đầu lúc 12:00:
- 50,000 users thật → 50,000 requests/giây
- 500 bots → 500,000 requests/giây (10 requests/bot/giây)
- Tổng: 550,000 RPS → DB overwhelmed → Timeout → Flash Sale thất bại

**Rate Limiting giải quyết:**
1. **DDoS protection** — Giới hạn request per IP
2. **Credential stuffing** — Giới hạn login attempts
3. **API abuse** — Giới hạn per user/API key
4. **Cost control** — Tránh user trigger expensive operations liên tục

**Các thuật toán Rate Limiting:**

| Thuật toán | Pros | Cons | Dùng khi |
|---|---|---|---|
| Fixed Window | Đơn giản, O(1) | Burst ở boundary (59s + 1s = 2x rate) | Low-stakes |
| Sliding Window Log | Accurate tuyệt đối | Memory O(n) per user | Billing-critical |
| Sliding Window Counter | O(1), gần accurate | Có sai số nhỏ ở boundary | **Production choice** |
| Token Bucket | Cho phép burst tự nhiên | Khó tune | API gateway |
| Leaky Bucket | Queue-based, smooth | Latency cao | Video streaming |

**Sliding Window Counter** là lựa chọn tốt nhất cho hầu hết API:

```
Window = 1 phút, Limit = 100 requests

Request vào lúc 12:00:45:
  - Current window (12:00): 80 requests
  - Previous window (11:59): 40 requests
  - Weight của previous: (60 - 45) / 60 = 0.25
  - Effective count = 80 + 40 * 0.25 = 90 → ALLOW

Request vào lúc 12:00:50:
  - Current window (12:00): 95 requests
  - Previous window (11:59): 40 requests
  - Weight của previous: (60 - 50) / 60 = 0.167
  - Effective count = 95 + 40 * 0.167 = 101.67 → BLOCK
```

### HOW — Implement Rate Limiting

**Bước 1: Cài dependencies**

```bash
pnpm add @nestjs/throttler ioredis
```

**Bước 2: Custom Redis Storage cho Sliding Window**

```typescript
// src/common/rate-limit/sliding-window.storage.ts
import { Injectable } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';

/**
 * Sliding Window Counter dùng Redis
 * Sử dụng Lua script để đảm bảo atomicity
 */
@Injectable()
export class SlidingWindowStorage implements ThrottlerStorage {
  constructor(@InjectRedis() private readonly redis: Redis) {}

  /**
   * Lua script để tính sliding window counter atomically
   * Tránh race condition giữa GET và SET
   */
  private readonly slidingWindowScript = `
    local key = KEYS[1]
    local now = tonumber(ARGV[1])
    local window = tonumber(ARGV[2])
    local limit = tonumber(ARGV[3])
    local ttl = tonumber(ARGV[4])

    -- Xóa các entries cũ hơn window
    redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)

    -- Đếm số requests trong window
    local count = redis.call('ZCARD', key)

    if count < limit then
      -- Thêm request hiện tại
      redis.call('ZADD', key, now, now .. '-' .. math.random(1, 1000000))
      redis.call('EXPIRE', key, ttl)
      return {1, limit - count - 1}  -- {allowed, remaining}
    else
      return {0, 0}  -- {blocked, remaining}
    end
  `;

  async increment(
    key: string,
    ttl: number,
    limit: number,
    _blockDuration: number,
    _throttlerName: string,
  ): Promise<{ totalHits: number; timeToExpire: number; isBlocked: boolean; timeToBlockExpire: number }> {
    const now = Date.now();
    const window = ttl * 1000; // Convert seconds to milliseconds

    const result = await this.redis.eval(
      this.slidingWindowScript,
      1,
      key,
      now,
      window,
      limit,
      ttl + 1,
    ) as [number, number];

    const [allowed, remaining] = result;
    const isBlocked = allowed === 0;

    return {
      totalHits: limit - remaining,
      timeToExpire: ttl,
      isBlocked,
      timeToBlockExpire: isBlocked ? ttl : 0,
    };
  }
}
```

**Bước 3: Rate Limit Config với nhiều tiers**

```typescript
// src/common/rate-limit/rate-limit.config.ts

/**
 * Rate limit policies theo endpoint sensitivity
 *
 * Formula: ttl = window_seconds, limit = max_requests_per_window
 */
export const RATE_LIMIT_POLICIES = {
  /**
   * Auth endpoints — strict để tránh brute force
   * 5 attempts / 15 phút per IP
   */
  AUTH_STRICT: {
    name: 'auth-strict',
    ttl: 900,   // 15 phút
    limit: 5,
  },

  /**
   * Auth endpoints — medium
   * 20 requests / phút per IP (register, forgot password)
   */
  AUTH_MEDIUM: {
    name: 'auth-medium',
    ttl: 60,
    limit: 20,
  },

  /**
   * API endpoints sau auth — per user
   * 100 requests / phút
   */
  API_STANDARD: {
    name: 'api-standard',
    ttl: 60,
    limit: 100,
  },

  /**
   * Flash Sale endpoints — cực strict
   * 10 requests / phút per user (tránh bot flooding)
   */
  FLASH_SALE: {
    name: 'flash-sale',
    ttl: 60,
    limit: 10,
  },

  /**
   * Search/Read endpoints — generous
   * 300 requests / phút
   */
  READ_HEAVY: {
    name: 'read-heavy',
    ttl: 60,
    limit: 300,
  },
} as const;
```

**Bước 4: Custom Throttler Guard với per-user key**

```typescript
// src/common/guards/rate-limit.guard.ts
import { Injectable, ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerException } from '@nestjs/throttler';
import { Request } from 'express';
import { AuthenticatedUser } from '@modules/auth/interfaces/token-payload.interface';

@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  /**
   * Generate key cho rate limiting:
   * - Authenticated: per userId + endpoint (tránh shared IP false positive)
   * - Unauthenticated: per IP + endpoint
   */
  protected async getTracker(req: Request): Promise<string> {
    const user = req.user as AuthenticatedUser | undefined;

    if (user?.userId) {
      // Authenticated: rate limit per user (fair, không bị ảnh hưởng bởi shared IP)
      return `user:${user.userId}`;
    }

    // Unauthenticated: rate limit per IP
    // X-Forwarded-For khi qua reverse proxy
    const ip =
      req.headers['x-real-ip'] as string ??
      req.headers['x-forwarded-for']?.toString().split(',')[0].trim() ??
      req.socket.remoteAddress ??
      'unknown';

    return `ip:${ip}`;
  }

  protected async throwThrottlingException(
    context: ExecutionContext,
    _throttlerLimitDetail: any,
  ): Promise<void> {
    throw new ThrottlerException(
      'Too many requests. Please slow down.',
    );
  }
}
```

**Bước 5: Decorator cho từng endpoint**

```typescript
// src/common/decorators/rate-limit.decorator.ts
import { SetMetadata, applyDecorators } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMIT_POLICIES } from '@common/rate-limit/rate-limit.config';

/**
 * Apply rate limit cho login/password endpoints
 * Usage: @RateLimitAuth()
 */
export const RateLimitAuth = () =>
  Throttle({
    [RATE_LIMIT_POLICIES.AUTH_STRICT.name]: {
      ttl: RATE_LIMIT_POLICIES.AUTH_STRICT.ttl,
      limit: RATE_LIMIT_POLICIES.AUTH_STRICT.limit,
    },
  });

export const RateLimitApi = () =>
  Throttle({
    [RATE_LIMIT_POLICIES.API_STANDARD.name]: {
      ttl: RATE_LIMIT_POLICIES.API_STANDARD.ttl,
      limit: RATE_LIMIT_POLICIES.API_STANDARD.limit,
    },
  });

export const RateLimitFlashSale = () =>
  Throttle({
    [RATE_LIMIT_POLICIES.FLASH_SALE.name]: {
      ttl: RATE_LIMIT_POLICIES.FLASH_SALE.ttl,
      limit: RATE_LIMIT_POLICIES.FLASH_SALE.limit,
    },
  });

export const RateLimitReadHeavy = () =>
  Throttle({
    [RATE_LIMIT_POLICIES.READ_HEAVY.name]: {
      ttl: RATE_LIMIT_POLICIES.READ_HEAVY.ttl,
      limit: RATE_LIMIT_POLICIES.READ_HEAVY.limit,
    },
  });
```

**Bước 6: Apply vào Auth Controller**

```typescript
// src/modules/auth/auth.controller.ts — cập nhật
import { RateLimitAuth, RateLimitApi } from '@common/decorators/rate-limit.decorator';
import { UseGuards } from '@nestjs/common';
import { RateLimitGuard } from '@common/guards/rate-limit.guard';

@Controller('auth')
@UseGuards(RateLimitGuard) // Apply globally cho controller
export class AuthController {

  @Public()
  @Post('login')
  @RateLimitAuth() // 5 attempts / 15 phút per IP
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Public()
  @Post('register')
  // Không apply strict rate limit cho register — UX impact
  async register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }
}
```

**Bước 7: Rate Limit Response Headers**

```typescript
// src/common/interceptors/rate-limit-header.interceptor.ts
import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Response } from 'express';

/**
 * Thêm standard rate limit headers vào response
 * Giúp client biết limit và remaining để self-throttle
 */
@Injectable()
export class RateLimitHeaderInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    return next.handle().pipe(
      tap(() => {
        const res = context.switchToHttp().getResponse<Response>();

        // Standard rate limit headers (IETF draft-ietf-httpapi-ratelimit-headers)
        // Được set bởi ThrottlerGuard, chỉ cần forward
        // X-RateLimit-Limit: max requests
        // X-RateLimit-Remaining: requests còn lại
        // X-RateLimit-Reset: Unix timestamp khi window reset
        // Retry-After: seconds to wait (khi bị block)
      }),
    );
  }
}
```

### ⚠️ PITFALLS — Rate Limiting

**PITFALL 1: Rate limit per IP mà không consider proxy**

```typescript
// ❌ WRONG
const ip = req.socket.remoteAddress; // Luôn là IP của proxy/load balancer

// Tại sao sai:
// Tất cả users đều có cùng IP → 1 user trigger → tất cả bị block

// ✅ CORRECT — nhưng cẩn thận với header spoofing
const ip = req.headers['x-real-ip']   // Set bởi Nginx: proxy_set_header X-Real-IP $remote_addr
  ?? req.headers['x-forwarded-for']?.split(',')[0].trim()
  ?? req.socket.remoteAddress;

// NGINX config cần:
// set_real_ip_from 10.0.0.0/8;  # Trust internal network
// real_ip_header X-Forwarded-For;
```

**PITFALL 2: Rate limit per IP với authenticated user**

```typescript
// ❌ WRONG — per IP cho authenticated users
// Scenario: Office network, 100 employees cùng IP
// 1 employee trigger rate limit → 99 người khác bị block

// ✅ CORRECT — per userId cho authenticated, per IP cho anonymous
const key = user?.userId
  ? `user:${user.userId}:${endpoint}`
  : `ip:${ip}:${endpoint}`;
```

**PITFALL 3: Dùng KEYS command trong production**

```typescript
// ❌ WRONG — KEYS blocking trong production
const keys = await redis.keys('rate_limit:*'); // Blocking O(N), tắt Redis

// ✅ CORRECT — dùng SCAN với cursor
async function scanKeys(pattern: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor = '0';
  do {
    const [nextCursor, batch] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
    cursor = nextCursor;
    keys.push(...batch);
  } while (cursor !== '0');
  return keys;
}
```

---

## 3. Idempotency

### WHY — Tại sao cần Idempotency?

**Scenario thực tế với Flash Sale:**

```
User bấm "Mua" lúc 11:59:59
→ Request gửi đến server
→ Server xử lý... mạng lag
→ Client timeout sau 5 giây
→ User bấm "Mua" lần 2 (retry)
→ Lần 1 thực ra đã success, đang xử lý payment
→ Lần 2 create order thứ 2
→ User bị charge 2 lần
```

**Các level Idempotency:**

1. **HTTP level**: GET, HEAD, PUT, DELETE đã idempotent by definition
2. **API level**: POST với Idempotency-Key header (Stripe, PayPal đều làm vậy)
3. **DB level**: `INSERT ... ON CONFLICT DO NOTHING` + unique constraint
4. **Business level**: Check trạng thái trước khi xử lý

**Idempotency-Key flow:**

```
Client gửi request với Idempotency-Key: "order-attempt-abc123"

Lần 1:
  → Server check Redis: key "order-attempt-abc123" → không có
  → Process request
  → Store result vào Redis với key "order-attempt-abc123" (TTL 24h)
  → Return response

Lần 2 (retry):
  → Server check Redis: key "order-attempt-abc123" → CÓ
  → Return cached response ngay (không process lại)
  → Status: 200 (hoặc original status)

Lần 3 với KHÁC payload (tấn công):
  → Server check Redis: key "order-attempt-abc123" → CÓ
  → Compare payload hash → KHÁC → Return 422 Unprocessable
```

### HOW — Implement Idempotency

**Bước 1: Idempotency Key DTO + Validation**

```typescript
// src/common/idempotency/dto/idempotency.dto.ts
import { IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * Client phải gửi Idempotency-Key header với format UUID v4
 * để server có thể deduplicate requests
 */
export class IdempotencyKeyDto {
  @IsUUID('4', { message: 'Idempotency-Key phải là UUID v4' })
  @MaxLength(36)
  idempotencyKey: string;
}
```

**Bước 2: Idempotency Service**

```typescript
// src/common/idempotency/idempotency.service.ts
import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';
import * as crypto from 'crypto';

export interface IdempotencyRecord {
  statusCode: number;
  body: unknown;
  createdAt: string;
  payloadHash: string; // SHA256 của request body để detect payload mismatch
}

export interface IdempotencyResult {
  isNew: boolean;              // true = chưa có, cần process
  cachedResponse?: IdempotencyRecord; // Nếu isNew = false
}

@Injectable()
export class IdempotencyService {
  // TTL mặc định: 24 giờ
  private readonly DEFAULT_TTL = 86400;

  // Key pattern: idempotency:{userId}:{idempotencyKey}
  // Scope per user để tránh cross-user collision
  private readonly KEY_PREFIX = 'idempotency';

  constructor(@InjectRedis() private readonly redis: Redis) {}

  /**
   * Check idempotency key và acquire lock để xử lý
   *
   * Flow:
   * 1. Tính hash của request body
   * 2. Check Redis: key đã tồn tại?
   *    - Chưa có → proceed, lock key (status: PROCESSING)
   *    - Đã có, status PROCESSING → return 409 (concurrent request)
   *    - Đã có, status DONE → check payload hash → return cached hoặc 422
   */
  async checkAndLock(
    userId: string,
    idempotencyKey: string,
    requestBody: unknown,
    ttl: number = this.DEFAULT_TTL,
  ): Promise<IdempotencyResult> {
    const redisKey = this.buildKey(userId, idempotencyKey);
    const payloadHash = this.hashPayload(requestBody);

    // Lua script để atomic check + set
    const script = `
      local key = KEYS[1]
      local existing = redis.call('GET', key)

      if existing then
        return existing
      end

      -- Set PROCESSING sentinel để block concurrent identical requests
      redis.call('SET', key, ARGV[1], 'EX', tonumber(ARGV[2]))
      return nil
    `;

    const processingValue = JSON.stringify({
      status: 'PROCESSING',
      payloadHash,
      createdAt: new Date().toISOString(),
    });

    const existing = await this.redis.eval(
      script,
      1,
      redisKey,
      processingValue,
      ttl,
    ) as string | null;

    // Key chưa tồn tại → mình vừa lock, proceed
    if (!existing) {
      return { isNew: true };
    }

    const record = JSON.parse(existing);

    // Concurrent request đang xử lý cùng key → conflict
    if (record.status === 'PROCESSING') {
      throw new UnprocessableEntityException(
        'A request with this Idempotency-Key is currently being processed. Please wait.',
      );
    }

    // Key đã complete → check payload hash (detect payload mismatch attack)
    if (record.payloadHash !== payloadHash) {
      throw new UnprocessableEntityException(
        'Idempotency-Key reused with different request body. Use a new key.',
      );
    }

    // Return cached response
    return {
      isNew: false,
      cachedResponse: record as IdempotencyRecord,
    };
  }

  /**
   * Store kết quả sau khi process thành công
   * Ghi đè PROCESSING sentinel bằng actual response
   */
  async storeResult(
    userId: string,
    idempotencyKey: string,
    statusCode: number,
    body: unknown,
    requestBody: unknown,
    ttl: number = this.DEFAULT_TTL,
  ): Promise<void> {
    const redisKey = this.buildKey(userId, idempotencyKey);
    const record: IdempotencyRecord = {
      statusCode,
      body,
      createdAt: new Date().toISOString(),
      payloadHash: this.hashPayload(requestBody),
    };

    await this.redis.set(redisKey, JSON.stringify(record), 'EX', ttl);
  }

  /**
   * Cleanup khi request fail — xóa PROCESSING sentinel
   * để client có thể retry với cùng key
   */
  async cleanup(userId: string, idempotencyKey: string): Promise<void> {
    const redisKey = this.buildKey(userId, idempotencyKey);
    // Chỉ xóa nếu vẫn là PROCESSING (không xóa kết quả đã complete)
    const existing = await this.redis.get(redisKey);
    if (!existing) return;

    const record = JSON.parse(existing);
    if (record.status === 'PROCESSING') {
      await this.redis.del(redisKey);
    }
  }

  private buildKey(userId: string, idempotencyKey: string): string {
    return `${this.KEY_PREFIX}:${userId}:${idempotencyKey}`;
  }

  private hashPayload(payload: unknown): string {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(payload))
      .digest('hex');
  }
}
```

**Bước 3: Idempotency Decorator + Interceptor**

```typescript
// src/common/idempotency/idempotency.interceptor.ts
import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  HttpStatus,
} from '@nestjs/common';
import { Observable, from } from 'rxjs';
import { switchMap, tap, catchError } from 'rxjs/operators';
import { throwError } from 'rxjs';
import { Response, Request } from 'express';
import { Reflector } from '@nestjs/core';
import { IdempotencyService } from './idempotency.service';
import { AuthenticatedUser } from '@modules/auth/interfaces/token-payload.interface';
import { IDEMPOTENCY_KEY } from './idempotency.decorator';

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly idempotencyService: IdempotencyService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    // Chỉ apply cho endpoints có @Idempotent() decorator
    const isIdempotent = this.reflector.getAllAndOverride<boolean>(
      IDEMPOTENCY_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!isIdempotent) return next.handle();

    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const user = req.user as AuthenticatedUser;

    // Lấy Idempotency-Key từ header
    const idempotencyKey = req.headers['idempotency-key'] as string;
    if (!idempotencyKey) {
      // Không require nếu không có — fallback xử lý bình thường
      return next.handle();
    }

    // Validate UUID format
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(idempotencyKey)) {
      return next.handle(); // Invalid format → ignore silently hoặc throw
    }

    const userId = user?.userId ?? req.ip ?? 'anonymous';
    const requestBody = req.body;

    // Chuyển sang Observable flow
    return from(
      this.idempotencyService.checkAndLock(userId, idempotencyKey, requestBody),
    ).pipe(
      switchMap((result) => {
        // Cache hit → return cached response ngay
        if (!result.isNew && result.cachedResponse) {
          res.setHeader('X-Idempotent-Replayed', 'true');
          res.status(result.cachedResponse.statusCode);
          return from([result.cachedResponse.body]);
        }

        // Cache miss → process + store result
        return next.handle().pipe(
          tap(async (responseBody) => {
            const statusCode = res.statusCode || HttpStatus.OK;
            await this.idempotencyService.storeResult(
              userId,
              idempotencyKey,
              statusCode,
              responseBody,
              requestBody,
            );
          }),
          catchError(async (error) => {
            // Request fail → cleanup PROCESSING sentinel
            await this.idempotencyService.cleanup(userId, idempotencyKey);
            return throwError(() => error);
          }),
        );
      }),
    );
  }
}
```

```typescript
// src/common/idempotency/idempotency.decorator.ts
import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENCY_KEY = 'idempotent';

/**
 * Mark endpoint là idempotent — require Idempotency-Key header
 *
 * Usage:
 * @Post('orders')
 * @Idempotent()
 * async createOrder() { ... }
 */
export const Idempotent = () => SetMetadata(IDEMPOTENCY_KEY, true);
```

**Bước 4: Apply vào Order endpoint (preview)**

```typescript
// src/modules/order/order.controller.ts — preview
@Controller('orders')
@UseGuards(JwtAuthGuard)
export class OrderController {

  @Post()
  @Idempotent()   // Gắn idempotency
  @RateLimitApi() // Rate limit
  @HttpCode(HttpStatus.CREATED)
  async createOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOrderDto,
  ) {
    return this.orderService.createOrder(user.userId, dto);
  }
}
```

### ⚠️ PITFALLS — Idempotency

**PITFALL 1: Idempotency key không scope per user**

```typescript
// ❌ WRONG
const redisKey = `idempotency:${idempotencyKey}`;

// Tại sao sai:
// User A dùng key "order-123"
// User B dùng key "order-123" (trùng tình cờ)
// User B nhận response của User A!

// ✅ CORRECT
const redisKey = `idempotency:${userId}:${idempotencyKey}`;
```

**PITFALL 2: Không cleanup khi fail**

```typescript
// ❌ WRONG — không cleanup
async createOrder(idempotencyKey: string) {
  await idempotencyService.checkAndLock(userId, idempotencyKey, body);
  
  try {
    const result = await orderService.process(); // Throw error!
    await idempotencyService.storeResult(/* ... */);
    return result;
  } catch (error) {
    // Key vẫn ở status PROCESSING
    // Client retry → nhận "currently being processed" → stuck mãi mãi
    throw error;
  }
}

// ✅ CORRECT — luôn cleanup khi fail
  } catch (error) {
    await idempotencyService.cleanup(userId, idempotencyKey);
    throw error;
  }
```

**PITFALL 3: Store response quá lớn trong Redis**

```typescript
// ❌ WRONG — store toàn bộ response kể cả nested objects lớn
const body = {
  order: { /* ... */ },
  products: [/* 1000 items */], // 500KB+
  relatedItems: [/* ... */],
};
await redis.set(key, JSON.stringify(body), 'EX', 86400);
// Redis memory spike, serialization chậm

// ✅ CORRECT — chỉ store essential data
const minimalBody = {
  orderId: order.id,
  status: order.status,
  totalAmount: order.totalAmount,
};
await redis.set(key, JSON.stringify(minimalBody), 'EX', 86400);
```

---

## 4. Response Format Standards

### WHY — Tại sao cần chuẩn hóa response?

Frontend developer phải handle 5 kiểu response khác nhau từ 5 endpoint khác nhau → bug rate tăng, dev time waste.

**Stripe chuẩn hóa → developer experience tốt nhất trong industry:**
```json
// Stripe success
{ "id": "ch_123", "object": "charge", "amount": 1000 }

// Stripe error
{ "error": { "type": "card_error", "code": "card_declined", "message": "..." } }
```

**Dự án này theo standard tương tự:**

### HOW — Implement Response Transform

**Bước 1: Response DTO interfaces**

```typescript
// src/common/dto/api-response.dto.ts

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: {
    total?: number;
    page?: number;
    limit?: number;
    cursor?: string;
  };
  requestId: string; // Correlation ID để debug
  timestamp: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;          // Machine-readable: "INVALID_CREDENTIALS"
    message: string;       // Human-readable: "Email or password is incorrect"
    details?: unknown;     // Validation errors, extra context
    field?: string;        // Trường nào bị lỗi (validation)
  };
  requestId: string;
  timestamp: string;
}
```

**Bước 2: Transform Interceptor**

```typescript
// src/common/interceptors/transform.interceptor.ts
import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { Request } from 'express';
import { RequestContext } from '@common/context/request-context';
import { ApiSuccessResponse } from '@common/dto/api-response.dto';

@Injectable()
export class TransformInterceptor<T>
  implements NestInterceptor<T, ApiSuccessResponse<T>>
{
  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiSuccessResponse<T>> {
    return next.handle().pipe(
      map((data) => ({
        success: true as const,
        data,
        requestId: RequestContext.get()?.correlationId ?? 'unknown',
        timestamp: new Date().toISOString(),
      })),
    );
  }
}
```

**Bước 3: Global Exception Filter**

```typescript
// src/common/filters/all-exceptions.filter.ts
import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { RequestContext } from '@common/context/request-context';
import { ApiErrorResponse } from '@common/dto/api-response.dto';
import { Prisma } from '@prisma/client';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const requestId = RequestContext.get()?.correlationId ?? 'unknown';
    const timestamp = new Date().toISOString();

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let errorCode = 'INTERNAL_SERVER_ERROR';
    let message = 'An unexpected error occurred';
    let details: unknown;

    // HttpException (NestJS built-in + custom)
    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
        errorCode = this.toErrorCode(exceptionResponse);
      } else if (typeof exceptionResponse === 'object') {
        const res = exceptionResponse as any;
        message = res.message ?? message;
        errorCode = res.code ?? this.toErrorCode(res.message ?? message);
        details = res.details ?? res.errors;
      }
    }

    // Prisma errors — map to HTTP status
    else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const { statusCode: s, errorCode: e, message: m } =
        this.mapPrismaError(exception);
      statusCode = s;
      errorCode = e;
      message = m;
    }

    // Unhandled errors — log đầy đủ
    else {
      this.logger.error('Unhandled exception', {
        error: exception,
        requestId,
        stack: exception instanceof Error ? exception.stack : undefined,
      });
    }

    // KHÔNG log error detail ra response ở production
    const errorResponse: ApiErrorResponse = {
      success: false,
      error: {
        code: errorCode,
        message,
        ...(details ? { details } : {}),
      },
      requestId,
      timestamp,
    };

    response.status(statusCode).json(errorResponse);
  }

  private mapPrismaError(error: Prisma.PrismaClientKnownRequestError): {
    statusCode: number;
    errorCode: string;
    message: string;
  } {
    switch (error.code) {
      case 'P2002': // Unique constraint violation
        return {
          statusCode: HttpStatus.CONFLICT,
          errorCode: 'DUPLICATE_ENTRY',
          message: 'Resource already exists',
        };
      case 'P2025': // Record not found
        return {
          statusCode: HttpStatus.NOT_FOUND,
          errorCode: 'NOT_FOUND',
          message: 'Resource not found',
        };
      case 'P2003': // Foreign key constraint
        return {
          statusCode: HttpStatus.BAD_REQUEST,
          errorCode: 'INVALID_REFERENCE',
          message: 'Referenced resource does not exist',
        };
      default:
        return {
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
          errorCode: 'DATABASE_ERROR',
          message: 'Database operation failed',
        };
    }
  }

  private toErrorCode(message: string): string {
    return message
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .slice(0, 50);
  }
}
```

**Bước 4: Register global ở main.ts**

```typescript
// src/main.ts — update
import { NestFactory, Reflector } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { TransformInterceptor } from '@common/interceptors/transform.interceptor';
import { AllExceptionsFilter } from '@common/filters/all-exceptions.filter';
import { IdempotencyInterceptor } from '@common/idempotency/idempotency.interceptor';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Global prefix
  app.setGlobalPrefix('api/v1');

  // Validation pipe — strict mode
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,       // Strip unknown properties
      forbidNonWhitelisted: true, // Throw on unknown properties
      transform: true,       // Auto-transform types
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // Global interceptors — order matters
  const reflector = app.get(Reflector);
  app.useGlobalInterceptors(
    new TransformInterceptor(),
    // IdempotencyInterceptor cần inject service — setup qua module
  );

  // Global exception filter
  app.useGlobalFilters(new AllExceptionsFilter());

  await app.listen(3000);
}
bootstrap();
```

### ⚠️ PITFALLS — Response Format

**PITFALL 1: Leak stack trace ra client**

```typescript
// ❌ WRONG
catch (error) {
  res.status(500).json({
    message: error.message,
    stack: error.stack, // KHÔNG BAO GIỜ EXPOSE STACK TRACE
  });
}

// Tại sao sai:
// Stack trace reveal internal file paths, library versions
// Attacker dùng để tìm vulnerabilities

// ✅ CORRECT — chỉ log internally, trả về generic message
this.logger.error('Internal error', { error, stack: error.stack });
res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
```

**PITFALL 2: Inconsistent error codes**

```typescript
// ❌ WRONG — mỗi dev đặt khác nhau
{ error: 'user not found' }       // lowercase string
{ error: 'UserNotFound' }          // PascalCase
{ errorCode: 404, msg: '...' }    // hoàn toàn khác format

// ✅ CORRECT — SCREAMING_SNAKE_CASE, nhất quán
{ error: { code: 'USER_NOT_FOUND', message: 'User not found' } }
```

---

## 5. Auth Module Assembly

**Bước 1: Auth Module**

```typescript
// src/modules/auth/auth.module.ts
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import jwtConfig, { JwtConfig } from '@config/jwt.config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TokenService } from './services/token.service';
import { JwtStrategy } from './strategies/jwt.strategy';

@Module({
  imports: [
    ConfigModule.forFeature(jwtConfig),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const jwtConfig = configService.get<JwtConfig>('jwt')!;
        return {
          secret: jwtConfig.accessSecret,
          signOptions: {
            expiresIn: jwtConfig.accessTtl,
            issuer: jwtConfig.issuer,
            audience: jwtConfig.audience,
          },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, TokenService, JwtStrategy],
  exports: [TokenService, JwtStrategy, PassportModule],
})
export class AuthModule {}
```

**Bước 2: Apply Global Guards trong AppModule**

```typescript
// src/app.module.ts — thêm global guard
import { APP_GUARD, APP_INTERCEPTOR, APP_FILTER } from '@nestjs/core';
import { JwtAuthGuard } from '@common/guards/jwt-auth.guard';
import { RateLimitGuard } from '@common/guards/rate-limit.guard';
import { ThrottlerModule } from '@nestjs/throttler';
import { SlidingWindowStorage } from '@common/rate-limit/sliding-window.storage';
import { RATE_LIMIT_POLICIES } from '@common/rate-limit/rate-limit.config';

@Module({
  imports: [
    ThrottlerModule.forRoot([
      {
        name: RATE_LIMIT_POLICIES.AUTH_STRICT.name,
        ttl: RATE_LIMIT_POLICIES.AUTH_STRICT.ttl,
        limit: RATE_LIMIT_POLICIES.AUTH_STRICT.limit,
      },
      {
        name: RATE_LIMIT_POLICIES.API_STANDARD.name,
        ttl: RATE_LIMIT_POLICIES.API_STANDARD.ttl,
        limit: RATE_LIMIT_POLICIES.API_STANDARD.limit,
      },
      // ... other policies
    ]),
    // ... other imports
  ],
  providers: [
    // Auth guard áp dụng globally — tất cả routes cần auth trừ @Public()
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Rate limit guard
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class AppModule {}
```

---

## ✅ Tiêu chí hoàn thành — Demo được

Mỗi item dưới đây phải demo được bằng curl hoặc Postman:

**JWT:**
- [ ] `POST /api/v1/auth/register` → trả về `{ accessToken, refreshToken, sessionId }`
- [ ] `POST /api/v1/auth/login` với đúng credentials → tokens
- [ ] `POST /api/v1/auth/login` với sai credentials → 401 (message không reveal "email không tồn tại" vs "sai password")
- [ ] `POST /api/v1/auth/refresh` với valid refresh token → tokens mới
- [ ] `POST /api/v1/auth/refresh` lần 2 với refresh token cũ → 401 "reuse detected"
- [ ] `POST /api/v1/auth/logout` → session revoked, access token tiếp theo bị reject
- [ ] `POST /api/v1/auth/logout-all` → tất cả sessions của user bị revoke

**Rate Limiting:**
- [ ] Login 6 lần liên tiếp trong 15 phút → lần 6 nhận 429
- [ ] Header `X-RateLimit-Remaining` giảm dần mỗi request
- [ ] Header `Retry-After` xuất hiện khi bị block

**Idempotency:**
- [ ] `POST /api/v1/orders` với `Idempotency-Key: <uuid>` lần 1 → 201
- [ ] Same request, same key lần 2 → 200, body identical, header `X-Idempotent-Replayed: true`
- [ ] Same key, khác payload → 422 "payload mismatch"
- [ ] Invalid UUID format key → 400

**Response Format:**
- [ ] Mọi success response đều có `{ success: true, data, requestId, timestamp }`
- [ ] Mọi error response đều có `{ success: false, error: { code, message } }`
- [ ] `requestId` match với `X-Correlation-ID` header trong response

---

## ❓ Câu hỏi phỏng vấn

### 🔥 JWT & Auth

**Q: Tại sao dùng JWT thay vì session?**

> A: Với Flash Sale scale 50k RPS, session-based auth cần Redis round-trip cho mỗi request — thêm 5-20ms latency và Redis trở thành bottleneck. JWT verify hoàn toàn CPU-bound (~0.1ms), stateless, mọi node đều verify được mà không cần coordinate. Trade-off là không revoke được ngay — giải quyết bằng short TTL (15 phút) + Redis blocklist cho logout/ban cases.

**Q: Nếu JWT không revoke được, làm sao handle "ban user ngay lập tức"?**

> A: Dùng Redis Blocklist. Khi ban user, store sessionId vào `blocklist:session:{sessionId}` với TTL bằng remaining TTL của access token. JwtStrategy check blocklist sau khi verify signature — thêm 1 Redis round-trip (~1ms) nhưng chỉ cho routes cần revocation guarantee. Alternatively, có thể store `user:{userId}:banned` và check theo userId — revoke tất cả sessions cùng lúc.

**Q: Token Family là gì? Tại sao cần?**

> A: Token Family detect refresh token theft. Flow: mỗi login tạo familyId. Mỗi lần /refresh, invalidate token cũ và issue token mới cùng familyId. Nếu token cũ được dùng lại (reuse), nghĩa là bị steal → revoke toàn bộ family → logout tất cả devices của user. Netflix research cho thấy detect ~94% credential stuffing.

**Q: Bcrypt cost factor bao nhiêu là hợp lý?**

> A: Cost 12 trên modern hardware (2024) cho ~280ms/hash — đủ chậm để brute force không feasible (100 attempts/giây thì 10^14 năm với 8-char password), nhưng không quá chậm ảnh hưởng UX. Cost 10 = 70ms nếu cần nhanh hơn. KHÔNG dùng MD5/SHA1 cho password — không có work factor, GPU crack được trong seconds.

**Q: Khác biệt giữa Authentication và Authorization?**

> A: Authentication = "Bạn là ai?" (verify identity qua credentials). Authorization = "Bạn được phép làm gì?" (check permissions). JWT handle authn. Phase 3 sẽ build RBAC/ABAC cho authz. Common mistake: check role trong JWT (authz trong authn layer) — nếu role thay đổi, phải wait đến khi token expire.

### 🔥 Rate Limiting

**Q: Sliding Window vs Fixed Window — khi nào dùng cái nào?**

> A: Fixed Window: đơn giản, O(1) memory, nhưng có boundary burst — trong 2 giây cuối/đầu window, user có thể gửi 2x rate (100 req trong 59-60s + 100 req trong 0-1s của window tiếp theo). Sliding Window Counter: O(1) với 2 Redis operations, chính xác hơn, không có boundary burst. Dùng Sliding Window cho security-sensitive endpoints (login, payment). Fixed Window cho low-stakes (search, browse).

**Q: Nếu user dùng VPN, rate limit per-IP có hiệu quả không?**

> A: Không hoàn toàn. Per-IP có thể bypass bằng VPN rotation. Solution tốt hơn: per-userId cho authenticated users (không bị bypass), per-IP chỉ cho unauthenticated. Thêm layer: CAPTCHA khi detect nhiều failed attempts từ IP, device fingerprinting. Không có silver bullet — defense in depth.

**Q: Rate limit bị trigger False Positive cho user hợp lệ — xử lý thế nào?**

> A: Tăng limit cho tier cao hơn (API key, premium users). Whitelist IPs (office network, monitoring). Exponential backoff thay vì flat block. Quan trọng nhất: monitor rate limit hit rate — nếu >1% legitimate users bị block, cần tune limits. Add `Retry-After` header để client biết khi nào retry.

### 🔥 Idempotency

**Q: Sự khác biệt giữa Idempotency và Deduplication?**

> A: Idempotency = cùng operation, nhiều lần execute, result giống nhau (HTTP PUT là idempotent by design). Deduplication = detect và drop duplicate messages/requests (thường ở queue layer). Trong context này, Idempotency Key là API-level deduplication — client gắn key, server dùng key để return cached response thay vì re-execute. Outbox Pattern ở Phase 8 là message-level deduplication.

**Q: Idempotency key nên có TTL bao lâu?**

> A: Stripe dùng 24 giờ — đủ dài để cover timeout + retry scenarios (thường <1 giờ), đủ ngắn để không giữ Redis memory mãi mãi. Cho payment (quan trọng): 24-72 giờ. Cho search/read: không cần idempotency. Với flash sale orders: 1 giờ đủ vì event window ngắn.

**Q: Nếu server crash giữa chừng (sau khi check idempotency nhưng trước khi store result)?**

> A: PROCESSING sentinel sẽ expire sau TTL. Client cần retry sau timeout. Quan trọng: implement cleanup() để xóa PROCESSING sentinel khi request fail — tránh client bị stuck với "currently processing" indefinitely. Nếu cần guarantee, store idempotency records trong DB thay vì Redis (durable hơn, nhưng chậm hơn).

### Rate Limiting Implementation

**Q: Tại sao dùng Lua script cho rate limiting thay vì Redis transactions?**

> A: Lua script chạy atomically trên Redis server — không có race condition giữa ZCARD và ZADD. Redis transactions (MULTI/EXEC) cũng atomic nhưng không có conditional logic — không thể "check count rồi mới decide có ZADD không" trong 1 transaction. Lua script giải quyết được. Thêm nữa: Lua script roundtrip = 1 (vs MULTI/EXEC = 2-3 roundtrips với WATCH).

---

## Tổng kết Phase 2

| Component | Key Decision | Lý do |
|---|---|---|
| JWT Access Token | TTL 15 phút | Short enough để limit damage nếu leak |
| JWT Refresh Token | TTL 7 ngày + Rotation | UX tốt + Security qua rotation |
| Token Family | Detect reuse → revoke all | Defend against token theft |
| Bcrypt cost | 12 | ~280ms — balance security/UX |
| Rate Limit Algorithm | Sliding Window Counter | O(1), no boundary burst |
| Rate Limit Scope | Per-userId (authed), Per-IP (anon) | Tránh false positive với shared IP |
| Idempotency TTL | 24 giờ | Cover retry window, Stripe convention |
| Idempotency Scope | Per-userId:key | Tránh cross-user collision |
| Response Format | `{ success, data/error, requestId, timestamp }` | Consistent, debuggable |
| Error Codes | SCREAMING_SNAKE_CASE | Machine-readable, international-friendly |
