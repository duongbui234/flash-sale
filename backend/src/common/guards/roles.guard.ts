import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { RoleType } from 'src/shared/constants/role.constant';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { Request } from 'express';
import { Role } from 'src/generated/prisma/enums';

@Injectable()
export class RoleGuard implements CanActivate {
    constructor(private reflector: Reflector) {}

    canActivate(context: ExecutionContext): boolean | Promise<boolean> | Observable<boolean> {
        // 1. ĐỌc metadata @Roles được gắn trên endpoind
        const requiredRoles = this.reflector.getAllAndOverride<RoleType[]>(ROLES_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);

        // 2. Nếu không có metadata @Roles thì cho phép truy cập
        if (!requiredRoles) {
            return true;
        }

        // 3. Lấy thông tin user từ request
        const { user } = context.switchToHttp().getRequest<Request>();

        // 4. Kiểm tra user có quyền truy cập không
        if (!requiredRoles.includes(user?.role as RoleType))
            throw new ForbiddenException('Bạn không có quyền truy cập');

        return true;
    }
}
