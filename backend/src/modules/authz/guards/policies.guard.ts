import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthzService } from '../authz.service';
import { REQUIRE_PERMISSIONS_KEY } from '../decorators/check-policies.decorator';
import type { AppPermission } from '@flash-sale/shared-types';
import { Request } from 'express';

@Injectable()
export class PoliciesGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly authzService: AuthzService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const permissions = this.reflector.getAllAndOverride<AppPermission[]>(REQUIRE_PERMISSIONS_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);

        if (!permissions || permissions.length === 0) return true;

        const { user } = context.switchToHttp().getRequest<Request>();
        if (!user) throw new ForbiddenException('User not authenticated');

        for (const permission of permissions) {
            const allowed = await this.authzService.enforcePermission(user.role, permission);
            if (!allowed) {
                throw new ForbiddenException(`Permission denied: ${user.role} lacks '${permission}'`);
            }
        }

        return true;
    }
}
