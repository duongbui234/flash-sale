import { Body, Controller, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
    constructor(private readonly authServ: AuthService) {}

    @Post('register')
    @ApiOperation({ summary: 'Đăng ký tài khoản' })
    async register(@Body() dto: RegisterDto) {
        return this.authServ.register(dto);
    }

    @Post('login')
    @ApiOperation({ summary: 'Đăng nhập tài khoản' })
    async login(@Body() dto: LoginDto) {
        return this.authServ.login(dto);
    }

    @Post('refresh')
    @ApiOperation({ summary: 'Làm mới token' })
    async refreshTokens(@Body() dto: RefreshTokenDto) {
        return this.authServ.refreshTokens(dto.refreshToken);
    }
}