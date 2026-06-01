import { Body, Controller, Param, Post, Req, Res, UnauthorizedException, UseGuards, Ip } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { Public } from 'src/common/decorators/public.decorator';
import { RateLimit } from 'src/common/decorators/rate-limit.decorator';
import { TokenBucket } from 'src/throttler/token-bucket.decorator';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { CsrfService } from 'src/common/csrf/csrf.service';
import { CsrfExempt } from 'src/common/csrf/csrf-exempt.decorator';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { UserAnonymizationService } from './services/user-anonymization.service';

interface JwtUser {
    id: string;
    sid: string;
    exp: number;
}

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
    constructor(
        private readonly authServ: AuthService,
        private readonly csrf: CsrfService,
        private readonly anonymizer: UserAnonymizationService,
    ) {}

    // Helper set cookie dùng chung
    private setRefreshTokenCookie(res: Response, refreshToken: string) {
        res.cookie('refreshToken', refreshToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            path: '/api/v1/auth/refresh',
            maxAge: 7 * 24 * 60 * 60 * 1000, // 7 ngày
        });
    }

    @Post('register')
    @Public()
    @CsrfExempt()
    @RateLimit({ max: 10, windowMs: 60_000 })
    @ApiOperation({ summary: 'Đăng ký tài khoản' })
    @ResponseMessage('Đăng ký thành công')
    @ApiResponse({ status: 201, description: 'Đăng ký thành công' })
    @ApiResponse({ status: 409, description: 'Email đã tồn tại' })
    async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
        const { accessToken, refreshToken, permissions } = await this.authServ.register(dto);
        this.setRefreshTokenCookie(res, refreshToken);
        this.csrf.issueToken(res);
        return { accessToken, permissions };
    }

    @Post('login')
    @Public()
    @CsrfExempt()
    @RateLimit({ max: 5, windowMs: 60_000 })
    @TokenBucket({ name: 'login' })
    @ApiOperation({ summary: 'Đăng nhập tài khoản' })
    @ResponseMessage('Đăng nhập thành công')
    @ApiResponse({ status: 200, description: 'Đăng nhập thành công' })
    @ApiResponse({ status: 401, description: 'Email hoặc mật khẩu không chính xác' })
    async login(@Body() dto: LoginDto, @Ip() ip: string, @Res({ passthrough: true }) res: Response) {
        const { accessToken, refreshToken, permissions } = await this.authServ.login(dto, ip);
        this.setRefreshTokenCookie(res, refreshToken);
        this.csrf.issueToken(res);
        return { accessToken, permissions };
    }

    @Post('refresh')
    @Public()
    @CsrfExempt()
    @RateLimit({ max: 20, windowMs: 60_000 })
    @ApiOperation({ summary: 'Làm mới token' })
    @ResponseMessage('Làm mới token thành công')
    @ApiBearerAuth()
    @ApiResponse({ status: 200, description: 'Làm mới token thành công' })
    @ApiResponse({ status: 401, description: 'Refresh token không hợp lệ' })
    async refreshTokens(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
        const refreshToken = (req.cookies as Record<string, string>)['refreshToken'];
        if (!refreshToken) throw new UnauthorizedException('Không có refresh token');

        const tokens = await this.authServ.refreshTokens(refreshToken);
        this.setRefreshTokenCookie(res, tokens.refreshToken);
        this.csrf.issueToken(res);
        return { accessToken: tokens.accessToken, permissions: tokens.permissions };
    }

    @Post('logout')
    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Đăng xuất tài khoản' })
    @ResponseMessage('Đăng xuất thành công')
    @ApiBearerAuth()
    @ApiResponse({ status: 200, description: 'Đăng xuất thành công' })
    async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
        const user = req.user as JwtUser;

        // Gọi service để xóa refresh token và đưa access token (sid) vào blocklist
        await this.authServ.logout(user.id, user.sid, user.exp);

        // Clear cookie ở frontend
        res.clearCookie('refreshToken', {
            path: '/api/v1/auth/refresh',
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
        });
        this.csrf.clearToken(res);

        return;
    }

    @Post(':userId/anonymize')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.USER.ANONYMIZE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Anonymize a user (admin only) — Phase 16' })
    @ApiResponse({ status: 200, description: 'User anonymized' })
    async anonymizeUser(@Param('userId') userId: string, @Body() dto: { reason: string }) {
        await this.anonymizer.anonymize(userId, dto.reason);
        return { message: `User ${userId} anonymized` };
    }
}
