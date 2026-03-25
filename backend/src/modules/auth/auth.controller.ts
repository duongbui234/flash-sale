import { Body, Controller, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
    constructor(private readonly authServ: AuthService) {}

    @Post('register')
    @ApiOperation({ summary: 'Đăng ký tài khoản' })
    @ResponseMessage('Đăng ký thành công')
    @ApiResponse({ status: 201, description: 'Đăng ký thành công' })
    @ApiResponse({ status: 409, description: 'Email đã tồn tại' })
    async register(@Body() dto: RegisterDto) {
        return this.authServ.register(dto);
    }

    @Post('login')
    @ApiOperation({ summary: 'Đăng nhập tài khoản' })
    @ResponseMessage('Đăng nhập thành công')
    @ApiResponse({ status: 200, description: 'Đăng nhập thành công' })
    @ApiResponse({ status: 401, description: 'Email hoặc mật khẩu không chính xác' })
    async login(@Body() dto: LoginDto) {
        return this.authServ.login(dto);
    }

    @Post('refresh')
    @ApiOperation({ summary: 'Làm mới token' })
    @ResponseMessage('Làm mới token thành công')
    @ApiBearerAuth()
    @ApiResponse({ status: 200, description: 'Làm mới token thành công' })
    @ApiResponse({ status: 401, description: 'Refresh token không hợp lệ' })
    async refreshTokens(@Body() dto: RefreshTokenDto) {
        return this.authServ.refreshTokens(dto.refreshToken);
    }
}
