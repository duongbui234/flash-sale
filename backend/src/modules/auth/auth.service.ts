import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';
import { RegisterDto } from './dto/register.dto';
import { PrismaService } from 'src/core/database/prisma.service';
import { JwtService } from '@nestjs/jwt';
import { RedisService } from 'src/core/cache/redis.service';
import { AuthzService } from '@modules/authz/authz.service';
import { AuditService } from 'src/core/audit/audit.service';
import { RealtimeSessionRegistry } from 'src/core/realtime/realtime-session.registry';
import * as bcrypt from 'bcrypt';
import { LoginDto } from './dto/login.dto';

// Hash giả để bcrypt.compare() luôn chạy kể cả khi user không tồn tại
// Mục đích: normalize response time → chống timing attack
const DUMMY_HASH = '$2b$12$invalidhashfortimingprotectionXXXXXXXXXXXXXXXXXX';
const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const TOKEN_TYPE = {
    ACCESS: 'access',
    REFRESH: 'refresh',
} as const;

interface RefreshTokenPayload {
    sub: string;
    sid: string;
    tokenType: typeof TOKEN_TYPE.REFRESH;
}

interface SessionMetadata {
    userId: string;
    role: string;
    createdAt: number;
    lastAuthAt?: number;
    lastSeenAt: number;
}

@Injectable()
export class AuthService {
    constructor(
        private readonly prismaServ: PrismaService,
        private readonly jwtServ: JwtService,
        private readonly redisServ: RedisService,
        private readonly authzServ: AuthzService,
        private readonly auditServ: AuditService,
        private readonly configService: ConfigService,
        private readonly realtimeSessions: RealtimeSessionRegistry,
    ) {}

    async register(dto: RegisterDto) {
        return this.prismaServ.$transaction(async (tx) => {
            const checkExisted = await tx.user.findUnique({ where: { email: dto.email } });
            if (checkExisted) throw new ConflictException('Email đã tồn tại');

            // M-09: saltRounds từ config, default 12 (production-safe)
            const saltRounds = this.configService.get<number>('BCRYPT_ROUNDS') ?? 12;
            const hashedPassword = await bcrypt.hash(dto.password, saltRounds);

            const user = await tx.user.create({
                data: { email: dto.email, password: hashedPassword, name: dto.name },
            });

            // H-06: audit log đăng ký
            this.auditServ.log({
                userId: user.id,
                action: 'user.registered',
                entityType: 'User',
                entityId: user.id,
                newValue: { email: dto.email },
            });

            return this.generateTokens(user.id, user.role);
        });
    }

    async login(dto: LoginDto, ip: string) {
        const redisClient = this.redisServ.getClient();
        const emailKey = `login_attempts:email:${dto.email}`;
        const ipKey = `login_attempts:ip:${ip}`;

        // Kiểm tra brute-force trước (kết quả sẽ dùng SAU bcrypt để normalize timing)
        const [emailAttempts, ipAttempts] = await Promise.all([redisClient.get(emailKey), redisClient.get(ipKey)]);
        const isEmailBlocked = !!emailAttempts && parseInt(emailAttempts) >= 5;
        const isIpBlocked = !!ipAttempts && parseInt(ipAttempts) >= 20;

        // Tìm user
        const user = await this.prismaServ.user.findUnique({ where: { email: dto.email } });

        // H-05: LUÔN chạy bcrypt để normalize response time — chống timing attack
        // Nếu user không tồn tại, compare với DUMMY_HASH (sẽ luôn fail nhưng mất ~same time)
        const isPasswordValid = await bcrypt.compare(dto.password, user?.password ?? DUMMY_HASH);

        // Throw brute-force error SAU bcrypt (timing đã được normalize)
        if (isEmailBlocked) {
            throw new UnauthorizedException('Tài khoản bị tạm khóa do sai quá 5 lần. Vui lòng thử lại sau 15 phút.');
        }
        if (isIpBlocked) {
            throw new UnauthorizedException('IP bị tạm khóa do sai quá nhiều lần. Vui lòng thử lại sau 1 giờ.');
        }

        if (!user || !isPasswordValid) {
            await this.incrementLoginAttempts(emailKey, ipKey);
            // H-06: audit login thất bại
            this.auditServ.log({
                action: 'user.login.failed',
                entityType: 'User',
                entityId: dto.email,
                newValue: { ip, reason: !user ? 'user_not_found' : 'wrong_password' },
            });
            throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
        }

        // Thành công → reset counters
        await redisClient.del(emailKey, ipKey);

        // H-06: audit login thành công
        this.auditServ.log({
            userId: user.id,
            action: 'user.login.success',
            entityType: 'User',
            entityId: user.id,
            newValue: { ip },
        });

        return this.generateTokens(user.id, user.role);
    }

    private async incrementLoginAttempts(emailKey: string, ipKey: string) {
        const redisClient = this.redisServ.getClient();

        const emailCount = await redisClient.incr(emailKey);
        if (emailCount === 1) await redisClient.expire(emailKey, 15 * 60);

        const ipCount = await redisClient.incr(ipKey);
        if (ipCount === 1) await redisClient.expire(ipKey, 60 * 60);
    }

    async logout(userId: string, sid: string, exp: number) {
        const redisClient = this.redisServ.getClient();

        await redisClient.del(`session:${sid}`, `refresh_token:${sid}`);
        await redisClient.zrem(`user_sessions:${userId}`, sid);
        // Socket realtime của phiên này chỉ được kiểm lúc bắt tay — phải ngắt chủ động
        this.realtimeSessions.disconnectSession(sid);

        const currentTimestamp = Math.floor(Date.now() / 1000);
        const expiresIn = exp - currentTimestamp;
        if (expiresIn > 0) {
            await redisClient.set(`blocklist:sid:${sid}`, '1', 'EX', expiresIn);
        }

        // H-06: audit logout
        this.auditServ.log({
            userId,
            action: 'user.logout',
            entityType: 'User',
            entityId: userId,
            newValue: { sid },
        });
    }

    async refreshTokens(refresh_token: string) {
        const redisClient = this.redisServ.getClient();

        const payload = await this.jwtServ.verifyAsync<RefreshTokenPayload>(refresh_token, {
            secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
        });
        if (payload.tokenType !== TOKEN_TYPE.REFRESH) {
            throw new UnauthorizedException('Refresh token không hợp lệ');
        }

        const user_id = payload.sub;
        const sid = payload.sid;

        const session = await redisClient.get(`session:${sid}`);
        if (!session) {
            await this.revokeSession(user_id, sid, 'missing_session');
            throw new UnauthorizedException('Phiên đăng nhập đã bị thu hồi');
        }

        // GETDEL atomic — tránh race condition refresh token rotation
        const storedToken = await redisClient.getdel(`refresh_token:${sid}`);
        if (!storedToken || !this.isRefreshTokenMatch(storedToken, refresh_token)) {
            await this.revokeSession(user_id, sid, 'refresh_token_reuse_detected');
            throw new UnauthorizedException('Refresh token không hợp lệ');
        }

        const user = await this.prismaServ.user.findUnique({ where: { id: user_id } });
        if (!user) throw new UnauthorizedException('User không tồn tại');

        // H-06: audit token refresh
        this.auditServ.log({
            userId: user_id,
            action: 'user.token.refreshed',
            entityType: 'User',
            entityId: user_id,
            newValue: { sid },
        });

        return this.generateTokens(user.id, user.role, sid);
    }

    private async generateTokens(user_id: string, role: string, existingSid?: string) {
        const sid = existingSid ?? randomUUID();

        const accessPayload = { sub: user_id, role, sid, tokenType: TOKEN_TYPE.ACCESS };
        const refreshPayload = { sub: user_id, sid, tokenType: TOKEN_TYPE.REFRESH };
        const accessToken = this.jwtServ.sign(accessPayload, { expiresIn: '15m' });
        const refreshToken = this.jwtServ.sign(refreshPayload, {
            secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
            expiresIn: '7d',
        });

        const redisClient = this.redisServ.getClient();
        const currentTimestamp = Date.now();
        const sessionKey = `user_sessions:${user_id}`;
        const existingSession = existingSid
            ? this.parseSessionMetadata(await redisClient.get(`session:${sid}`))
            : undefined;
        const sessionMetadata: SessionMetadata = {
            userId: user_id,
            role,
            createdAt: existingSession?.createdAt ?? currentTimestamp,
            lastAuthAt: existingSession?.lastAuthAt ?? existingSession?.createdAt ?? currentTimestamp,
            lastSeenAt: currentTimestamp,
        };

        // Allowlist phiên active: guard phải thấy key này thì access token mới được dùng.
        await redisClient.set(`session:${sid}`, JSON.stringify(sessionMetadata), 'EX', REFRESH_TOKEN_TTL_SECONDS);
        await redisClient.zadd(sessionKey, currentTimestamp, sid);
        await redisClient.set(
            `refresh_token:${sid}`,
            this.hashRefreshToken(refreshToken),
            'EX',
            REFRESH_TOKEN_TTL_SECONDS,
        );

        // Giới hạn 5 thiết bị / user — kick thiết bị cũ nhất
        const maxSessions = 5;
        const sessionCount = await redisClient.zcard(sessionKey);
        if (sessionCount > maxSessions) {
            const elementsToRemove = sessionCount - maxSessions;
            const oldSids = await redisClient.zrange(sessionKey, 0, elementsToRemove - 1);
            for (const oldSid of oldSids) {
                await redisClient.zrem(sessionKey, oldSid);
                await redisClient.del(`session:${oldSid}`, `refresh_token:${oldSid}`);
                await redisClient.set(`blocklist:sid:${oldSid}`, '1', 'EX', ACCESS_TOKEN_TTL_SECONDS);
                this.realtimeSessions.disconnectSession(oldSid);
            }
        }

        const permissions = await this.authzServ.getPermissionsForRole(role);
        return { accessToken, refreshToken, permissions };
    }

    private hashRefreshToken(refreshToken: string): string {
        return createHash('sha256').update(refreshToken).digest('hex');
    }

    private isRefreshTokenMatch(storedHash: string, refreshToken: string): boolean {
        const incomingHash = this.hashRefreshToken(refreshToken);
        const stored = Buffer.from(storedHash, 'hex');
        const incoming = Buffer.from(incomingHash, 'hex');
        return stored.length === incoming.length && timingSafeEqual(stored, incoming);
    }

    private parseSessionMetadata(value: string | null): SessionMetadata | undefined {
        if (!value) return undefined;
        try {
            return JSON.parse(value) as SessionMetadata;
        } catch {
            return undefined;
        }
    }

    private async revokeSession(userId: string, sid: string, reason: string) {
        const redisClient = this.redisServ.getClient();
        await redisClient.del(`session:${sid}`, `refresh_token:${sid}`);
        await redisClient.zrem(`user_sessions:${userId}`, sid);
        await redisClient.set(`blocklist:sid:${sid}`, '1', 'EX', ACCESS_TOKEN_TTL_SECONDS);
        this.realtimeSessions.disconnectSession(sid);

        this.auditServ.log({
            userId,
            action: 'user.refresh_token.reuse_detected',
            entityType: 'User',
            entityId: userId,
            newValue: { sid, reason },
        });
    }
}
