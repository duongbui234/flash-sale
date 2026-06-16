import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RequireRecentAuthGuard } from 'src/common/guards/require-recent-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { RateLimit } from 'src/common/decorators/rate-limit.decorator';
import { UseIdempotency } from '@modules/idempotency/decorators/use-idempotency.decorator';
import { RefundService } from './refund.service';
import { RefundRequestFilterDto } from './dto/refund-request-filter.dto';
import { ApproveRefundRequestDto } from './dto/approve-refund-request.dto';
import { RejectRefundRequestDto } from './dto/reject-refund-request.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('Refund Admin')
@ApiBearerAuth()
@Controller('admin/refund-requests')
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class RefundAdminController {
    constructor(private readonly service: RefundService) {}

    @Get()
    @RequirePermissions('refund:manage')
    @ApiOperation({ summary: 'Admin list refund requests với filter status' })
    listAdmin(@Query() filter: RefundRequestFilterDto) {
        return this.service.listAdmin(filter);
    }

    @Get(':id')
    @RequirePermissions('refund:manage')
    @ApiOperation({ summary: 'Admin xem detail refund request với order + buyer' })
    getOne(@Param('id', new ParseUUIDPipe({ version: undefined })) id: string) {
        return this.service.getAdminOne(id);
    }

    @Patch(':id/approve')
    @UseGuards(RequireRecentAuthGuard)
    @RequirePermissions('refund:manage')
    @RateLimit({ max: 5, windowMs: 60_000 })
    @UseIdempotency()
    @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUID v4 hoặc unique key cho approve retry' })
    @ApiOperation({ summary: 'Approve refund request — gọi payment provider, idempotent qua Idempotency-Key' })
    approve(
        @Param('id', new ParseUUIDPipe({ version: undefined })) id: string,
        @Body() dto: ApproveRefundRequestDto,
        @Req() req: Request,
    ) {
        const admin = req.user as AuthenticatedUser;
        return this.service.approve(admin.id, id, dto.adminNote, req.ip ?? '127.0.0.1');
    }

    @Patch(':id/reject')
    @UseGuards(RequireRecentAuthGuard)
    @RequirePermissions('refund:manage')
    @ApiOperation({ summary: 'Reject refund request với admin note' })
    reject(
        @Param('id', new ParseUUIDPipe({ version: undefined })) id: string,
        @Body() dto: RejectRefundRequestDto,
        @Req() req: Request,
    ) {
        const admin = req.user as AuthenticatedUser;
        return this.service.reject(admin.id, id, dto.adminNote);
    }
}
