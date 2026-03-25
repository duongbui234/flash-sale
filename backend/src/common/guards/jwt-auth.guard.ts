import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';

@Injectable()
export class JwtAuthGuard implements CanActivate {
    constructor(private readonly jwtServ: JwtService) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<Request>();

        // Trich xuat token tu header
        const token = this.extractTokenFromHeader(request);
        if (!token) {
            throw new UnauthorizedException('Token không tồn tại');
        }

        try {
            const payload = await this.jwtServ.verifyAsync(token);
            request.user = { id: payload.sub, role: payload.role };
        } catch (error) {
            throw new UnauthorizedException('Token không hợp lệ');
        }

        return true;
    }

    private extractTokenFromHeader(request: Request): string | undefined {
        const [type, token] = request.headers.authorization?.split(' ') ?? [];
        return type === 'Bearer' ? token : undefined;
    }
}
