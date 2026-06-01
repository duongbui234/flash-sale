import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FEATURE_FLAG_KEY } from './feature-flag.decorator';
import { FeatureFlagsService } from './feature-flags.service';
import type { EvalContext } from './types';

interface RequestWithUser {
    user?: { id?: string; role?: string };
}

@Injectable()
export class FeatureFlagGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly featureFlagsService: FeatureFlagsService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const flagName = this.reflector.get<string>(FEATURE_FLAG_KEY, context.getHandler());
        if (!flagName) return true; // No decorator → pass through

        const request = context.switchToHttp().getRequest<RequestWithUser>();
        const ctx: EvalContext = {
            userId: request.user?.id,
            role: request.user?.role,
        };

        const enabled = await this.featureFlagsService.isEnabled(flagName, ctx);
        if (!enabled) throw new NotFoundException(); // Info hiding — 404 not 403
        return true;
    }
}
