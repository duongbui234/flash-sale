import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RegisterDto } from './dto/register.dto';
import { PrismaService } from 'src/core/database/prisma.service';
import { JwtService } from '@nestjs/jwt';
import { RedisService } from 'src/core/cache/redis.service';
import { AuthzService } from '@modules/authz/authz.service';
import * as bcrypt from 'bcrypt';
import { LoginDto } from './dto/login.dto';

@Injectable()
export class AuthService {
    constructor(
        private readonly prismaServ: PrismaService,
        private readonly jwtServ: JwtService,
        private readonly redisServ: RedisService,
        private readonly authzServ: AuthzService,
    ) {}

    async register(dto: RegisterDto) {
        // $transaction: Nếu bất kỳ bước nào fail → Rollback tất cả
        return this.prismaServ.$transaction(async (tx) => {
            // 1. Check email exists
            const checkExisted = await tx.user.findUnique({
                where: {
                    email: dto.email,
                },
            });
            if (checkExisted) {
                throw new ConflictException('Email đã tồn tại');
            }

            // 2. Hash password
            const hashedPassword = await bcrypt.hash(dto.password, 10);
            // 3. Create user
            const user = await tx.user.create({
                data: {
                    email: dto.email,
                    password: hashedPassword,
                    name: dto.name,
                },
            });
            // 4. Generate JWT
            return this.generateTokens(user.id, user.role);
        });
    }

    async login(dto: LoginDto, ip: string) {
        const redisClient = this.redisServ.getClient();
        const emailKey = `login_attempts:email:${dto.email}`;
        const ipKey = `login_attempts:ip:${ip}`;

        // 1. Kiểm tra xem có bị lock không
        const emailAttempts = await redisClient.get(emailKey);
        if (emailAttempts && parseInt(emailAttempts) >= 5) {
            throw new UnauthorizedException('Tài khoản bị tạm khóa do sai quá 5 lần. Vui lòng thử lại sau 15 phút.');
        }

        const ipAttempts = await redisClient.get(ipKey);
        if (ipAttempts && parseInt(ipAttempts) >= 20) {
            throw new UnauthorizedException('IP bị tạm khóa do sai quá nhiều lần. Vui lòng thử lại sau 1 giờ.');
        }

        // 2. Tìm user theo email
        const user = await this.prismaServ.user.findUnique({
            where: { email: dto.email },
        });

        if (!user) {
            await this.incrementLoginAttempts(emailKey, ipKey);
            throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
        }

        // 3. Check password
        const isPasswordValid = await bcrypt.compare(dto.password, user.password);
        if (!isPasswordValid) {
            await this.incrementLoginAttempts(emailKey, ipKey);
            throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
        }

        // 4. Nếu thành công -> reset counters
        await redisClient.del(emailKey, ipKey);

        // 5. Generate JWT
        return this.generateTokens(user.id, user.role);
    }

    private async incrementLoginAttempts(emailKey: string, ipKey: string) {
        const redisClient = this.redisServ.getClient();

        const emailCount = await redisClient.incr(emailKey);
        if (emailCount === 1) {
            await redisClient.expire(emailKey, 15 * 60); // 15 phút
        }

        const ipCount = await redisClient.incr(ipKey);
        if (ipCount === 1) {
            await redisClient.expire(ipKey, 60 * 60); // 1 giờ
        }
    }

    async logout(userId: string, sid: string, exp: number) {
        const redisClient = this.redisServ.getClient();

        // Xóa refresh token gốc khỏi Redis để không thể refresh nữa (xoá theo sid)
        await redisClient.del(`refresh_token:${sid}`);

        // Xóa sid khỏi user_sessions (ZSET)
        await redisClient.zrem(`user_sessions:${userId}`, sid);

        // Thêm sid vào blocklist. Mọi access tokens từ session này đều vô lực.
        // TTL bằng số giây còn lại của access token (exp - current)
        const currentTimestamp = Math.floor(Date.now() / 1000);
        const expiresIn = exp - currentTimestamp;

        if (expiresIn > 0) {
            await redisClient.set(`blocklist:sid:${sid}`, '1', 'EX', expiresIn);
        }
    }

    async refreshTokens(refresh_token: string) {
        const redisClient = this.redisServ.getClient();

        const payload = await this.jwtServ.verifyAsync<{ sub: string; sid: string }>(refresh_token);
        const user_id = payload.sub;
        const sid = payload.sid;

        // GETDEL: atomic GET + DELETE — tránh race condition khi 2 request đồng thời refresh
        // Request đầu tiên nhận token và xóa nó; request thứ hai nhận null → bị reject
        const storedToken = await redisClient.getdel(`refresh_token:${sid}`);
        if (!storedToken || storedToken !== refresh_token) {
            await redisClient.zrem(`user_sessions:${user_id}`, sid);
            throw new UnauthorizedException('Refresh token không hợp lệ');
        }
        // Không cần DEL riêng — GETDEL đã xóa token atomically ở trên

        const user = await this.prismaServ.user.findUnique({
            where: { id: user_id },
        });
        if (!user) {
            throw new UnauthorizedException('User không tồn tại');
        }

        // Return new tokens NHƯNG GIỮ NGUYÊN SID (cùng phiên thiết bị)
        return this.generateTokens(user.id, user.role, sid);
    }

    private async generateTokens(user_id: string, role: string, existingSid?: string) {
        const sid = existingSid || randomUUID();

        const payload = {
            sub: user_id,
            role,
            sid,
        };
        const accessToken = this.jwtServ.sign(payload, { expiresIn: '15m' });
        const refreshToken = this.jwtServ.sign(payload, { expiresIn: '7d' });

        const redisClient = this.redisServ.getClient();
        const currentTimestamp = Date.now();
        const sessionKey = `user_sessions:${user_id}`;

        // 1. Thêm/cập nhật session vào ZSET (Dùng timestamp làm score)
        await redisClient.zadd(sessionKey, currentTimestamp, sid);

        // 2. Lưu refresh token độc lập theo mác sid
        await redisClient.set(`refresh_token:${sid}`, refreshToken, 'EX', 7 * 24 * 60 * 60);

        // 3. Giới hạn số lượng thiết bị tối đa (Ví dụ: 5 thiết bị / 1 user)
        const maxSessions = 5;
        const sessionCount = await redisClient.zcard(sessionKey);

        if (sessionCount > maxSessions) {
            // Tính số lượng thiết bị thừa cần đá ra ngoài
            const elementsToRemove = sessionCount - maxSessions;
            // Lấy ra danh sách các sid cũ nhất
            const oldSids = await redisClient.zrange(sessionKey, 0, elementsToRemove - 1);

            for (const oldSid of oldSids) {
                // Xoá khỏi ZSET
                await redisClient.zrem(sessionKey, oldSid);
                // Đốt Refresh Token thiết bị cũ
                await redisClient.del(`refresh_token:${oldSid}`);
                // Quăng thiết bị cũ vào Blocklist (15 phút là đủ để kill Access Token của nó)
                await redisClient.set(`blocklist:sid:${oldSid}`, '1', 'EX', 15 * 60);
            }
        }

        const permissions = await this.authzServ.getPermissionsForRole(role);

        return { accessToken, refreshToken, permissions };
    }
}
