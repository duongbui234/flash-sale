import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RequireRecentAuthGuard } from 'src/common/guards/require-recent-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { RefundService } from './refund.service';
import { CreateRefundRequestDto } from './dto/create-refund-request.dto';
import { RefundRequestFilterDto } from './dto/refund-request-filter.dto';
import { toRefundRequestDto } from './refund.mapper';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('Refund')
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class RefundController {
    constructor(private readonly service: RefundService) {}

    @Post('orders/:id/refund-request')
    @UseGuards(RequireRecentAuthGuard)
    @RequirePermissions('order:update')
    @ApiOperation({ summary: 'Buyer tạo yêu cầu hoàn tiền cho đơn DELIVERED/COMPLETED' })
    create(
        @Param('id', new ParseUUIDPipe({ version: undefined })) orderId: string,
        @Body() dto: CreateRefundRequestDto,
        @Req() req: Request,
    ) {
        const user = req.user as AuthenticatedUser;
        return this.service.create(user.id, orderId, dto);
    }

    @Get('refund-requests/me')
    @RequirePermissions('order:read')
    @ApiOperation({ summary: 'Buyer xem list yêu cầu hoàn tiền của mình' })
    listMine(@Query() filter: RefundRequestFilterDto, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        return this.service.listMine(user.id, filter);
    }

    @Get('refund-requests/:id')
    @RequirePermissions('order:read')
    @ApiOperation({ summary: 'Buyer xem detail 1 yêu cầu hoàn tiền của mình' })
    async getOne(@Param('id', new ParseUUIDPipe({ version: undefined })) id: string, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        const row = await this.service.getOne(user.id, id, false);
        return toRefundRequestDto(row);
    }

    @Patch('refund-requests/:id/cancel')
    @UseGuards(RequireRecentAuthGuard)
    @RequirePermissions('order:update')
    @ApiOperation({ summary: 'Buyer hủy yêu cầu hoàn tiền khi còn PENDING' })
    cancel(@Param('id', new ParseUUIDPipe({ version: undefined })) id: string, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        return this.service.cancel(user.id, id);
    }
}
