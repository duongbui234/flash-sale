import { Controller, Get, Logger, Req } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from 'src/common/decorators/public.decorator';
import { FeatureFlagsService } from '../../core/feature-flags/feature-flags.service';

interface JwtPayload {
    sub: string;
    role: string;
    tokenType?: string;
}

/**
 * Public bootstrap endpoint for frontend SDK.
 *
 * - Anonymous calls allowed (returns flags for unauth context).
 * - If `Authorization: Bearer <token>` present, parsed best-effort for
 *   personalized rollout — invalid token = treated as anonymous (no 401).
 */
@ApiTags('Feature Flags — Public')
@Controller('feature-flags')
export class FeatureFlagsPublicController {
    private readonly logger = new Logger(FeatureFlagsPublicController.name);

    constructor(
        private readonly featureFlags: FeatureFlagsService,
        private readonly jwtService: JwtService,
    ) {}

    @Public()
    @Get('bootstrap')
    @ApiOperation({
        summary: 'Bootstrap client-visible flags for current user (anonymous allowed)',
    })
    async bootstrap(@Req() req: Request) {
        const ctx = this.tryParseUser(req);
        const flags = await this.featureFlags.evaluateClientVisible(ctx);
        return {
            flags,
            evaluatedAt: new Date().toISOString(),
        };
    }

    /** Best-effort JWT parse — anonymous on any failure. */
    private tryParseUser(req: Request): { userId?: string; role?: string } {
        const auth = req.headers.authorization;
        if (!auth) return {};
        const [type, token] = auth.split(' ');
        if (type !== 'Bearer' || !token) return {};
        try {
            const payload = this.jwtService.verify<JwtPayload>(token);
            if (payload.tokenType !== 'access') return {};
            return { userId: payload.sub, role: payload.role };
        } catch {
            return {};
        }
    }
}
