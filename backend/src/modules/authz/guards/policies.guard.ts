import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthzService } from '../authz.service';
import { CHECK_POLICIES_KEY, PolicyRule } from '../decorators/check-policies.decorator';
import { Request } from 'express';

@Injectable()
export class PoliciesGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly authzService: AuthzService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const rules = this.reflector.getAllAndOverride<PolicyRule[]>(CHECK_POLICIES_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);

        if (!rules || rules.length === 0) return true;

        const { user } = context.switchToHttp().getRequest<Request>();
        if (!user) throw new ForbiddenException('User not authenticated');

        for (const rule of rules) {
            const allowed = await this.authzService.enforce(user.role, rule.resource, rule.action);
            if (!allowed) {
                throw new ForbiddenException(
                    `Permission denied: ${user.role} cannot ${rule.action} on ${rule.resource}`,
                );
            }
        }

        return true;
    }
}
