import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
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

    async login(dto: LoginDto) {
        // 1. Tìm user theo email
        const user = await this.prismaServ.user.findUnique({
            where: {
                email: dto.email,
            },
        });
        if (!user) {
            throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
        }
        // 2. Check password
        const isPasswordValid = await bcrypt.compare(dto.password, user.password);
        if (!isPasswordValid) {
            throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
        }
        // 3. Generate JWT
        return this.generateTokens(user.id, user.role);
    }

    async refreshTokens(refresh_token: string) {
        const redisClient = this.redisServ.getClient();

        const payload = await this.jwtServ.verifyAsync(refresh_token);
        const user_id = payload.sub;

        const storedToken = await redisClient.get(`refresh_token:${user_id}`);
        if (!storedToken || storedToken !== refresh_token) {
            await redisClient.del(`refresh_token:${user_id}`);
            throw new UnauthorizedException('Refresh token không hợp lệ');
        }

        await redisClient.del(`refresh_token:${user_id}`);

        const user = await this.prismaServ.user.findUnique({
            where: { id: user_id },
        });
        if (!user) {
            throw new UnauthorizedException('User không tồn tại');
        }
        return this.generateTokens(user.id, user.role);
    }

    private async generateTokens(user_id: string, role: string) {
        const payload = {
            sub: user_id,
            role,
        };
        const accessToken = this.jwtServ.sign(payload, { expiresIn: '15m' });
        const refreshToken = this.jwtServ.sign(payload, { expiresIn: '7d' });

        const redisClient = this.redisServ.getClient();
        await redisClient.set(`refresh_token:${user_id}`, refreshToken, 'EX', 60 * 60 * 24 * 7);

        // Lấy permissions từ Casbin dựa trên role
        const permissions = await this.authzServ.getPermissionsForRole(role);

        return { accessToken, refreshToken, permissions };
    }
}
