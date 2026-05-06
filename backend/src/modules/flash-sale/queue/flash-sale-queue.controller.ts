import { Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RateLimit } from 'src/common/decorators/rate-limit.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';

import { FlashSaleQueueService } from './flash-sale-queue.service';

interface AuthenticatedUser {
    id: string;
}

@ApiTags('Flash Sale - Queue')
@Controller('flash-sale/campaigns/:id/queue')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class FlashSaleQueueController {
    constructor(private readonly queueService: FlashSaleQueueService) {}

    /**
     * Buyer join virtual queue — endpoint user click "Mua ngay" lần đầu.
     *
     * Rate limit: 5 req / 10s. Strict vì 1 user join 5 lần là dấu hiệu bot/double-click.
     *
     * @param campaignId - UUID campaign (path param)
     * @param req - Express Request — `req.user.id` đã được JwtAuthGuard set
     * @returns `{ position, estimatedWaitSeconds }`
     */
    @Post('join')
    @RequirePermissions('flash-sale:join')
    @RateLimit({ max: 5, windowMs: 10_000 })
    @ApiOperation({ summary: 'User join virtual queue cho campaign' })
    join(@Param('id', ParseUUIDPipe) campaignId: string, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        return this.queueService.joinQueue(campaignId, user.id);
    }

    /**
     * Polling endpoint cho FE check vị trí — fallback khi WS chưa connect hoặc page refresh.
     *
     * Rate limit lỏng hơn (30 req / 10s) vì FE poll mỗi 2s là bình thường.
     *
     * @param campaignId - UUID campaign
     * @param req - Express Request
     * @returns Discriminated union: IN_QUEUE / CHECKOUT_READY / NOT_IN_QUEUE
     */
    @Get('position')
    @RateLimit({ max: 30, windowMs: 10_000 })
    @ApiOperation({ summary: 'Check vị trí trong queue' })
    position(@Param('id', ParseUUIDPipe) campaignId: string, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        return this.queueService.getPosition(campaignId, user.id);
    }
}
