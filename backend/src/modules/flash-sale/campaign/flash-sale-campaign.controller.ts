import {
    BadRequestException,
    Body,
    Controller,
    Delete,
    Get,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    Query,
    Req,
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { FlashSaleCampaignStatus } from 'src/generated/prisma/client';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { Public } from 'src/common/decorators/public.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';

import { FlashSaleCampaignService } from './flash-sale-campaign.service';
import { CreateCampaignDto, ListCampaignsQueryDto, UpdateCampaignDto } from '../dto/create-campaign.dto';
import { AddItemsDto } from '../dto/add-items.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('Flash Sale - Campaign')
@Controller('flash-sale/campaigns')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class FlashSaleCampaignController {
    constructor(private readonly campaignService: FlashSaleCampaignService) {}

    // ── ADMIN ─────────────────────────────────────────────────────────

    /**
     * Tạo campaign DRAFT mới.
     * @param dto - {@link CreateCampaignDto} body validated qua class-validator
     * @param req - Express Request, `req.user.id` từ JwtAuthGuard
     */
    @Post()
    @RequirePermissions('flash-sale:create')
    @ApiOperation({ summary: 'Tạo Flash Sale campaign mới (status DRAFT)' })
    create(@Body() dto: CreateCampaignDto, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        return this.campaignService.create(user.id, dto);
    }

    /**
     * Sửa metadata campaign — chỉ DRAFT.
     * @param id - UUID campaign (path)
     * @param dto - {@link UpdateCampaignDto} partial
     */
    @Patch(':id')
    @RequirePermissions('flash-sale:update')
    @ApiOperation({ summary: 'Sửa metadata campaign DRAFT' })
    update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCampaignDto) {
        return this.campaignService.update(id, dto);
    }

    /**
     * Thêm 1+ SKU vào campaign DRAFT — pre-allocate kho flash.
     * @param id - UUID campaign
     * @param dto - {@link AddItemsDto}: `{ items: [{ skuId, flashSalePrice, allocatedStock }] }`
     */
    @Post(':id/items')
    @RequirePermissions('flash-sale:update')
    @ApiOperation({ summary: 'Thêm items vào campaign DRAFT — pre-allocate inventory' })
    addItems(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddItemsDto) {
        return this.campaignService.addItems(id, dto);
    }

    /**
     * Xoá item khỏi campaign DRAFT — hoàn budget kho.
     * @param id - UUID campaign
     * @param itemId - UUID FlashSaleItem
     */
    @Delete(':id/items/:itemId')
    @RequirePermissions('flash-sale:update')
    @ApiOperation({ summary: 'Xoá item khỏi campaign DRAFT — release inventory' })
    removeItem(@Param('id', ParseUUIDPipe) id: string, @Param('itemId', ParseUUIDPipe) itemId: string) {
        return this.campaignService.removeItem(id, itemId);
    }

    /**
     * Schedule campaign — DRAFT → SCHEDULED + enqueue 3 BullMQ delayed jobs.
     * Yêu cầu `startTime - now > 5min` (đảm bảo prewarm có delay > 0).
     * @param id - UUID campaign
     */
    @Post(':id/schedule')
    @RequirePermissions('flash-sale:schedule')
    @ApiOperation({ summary: 'Schedule campaign (DRAFT → SCHEDULED) + enqueue BullMQ jobs' })
    schedule(@Param('id', ParseUUIDPipe) id: string) {
        return this.campaignService.schedule(id);
    }

    /**
     * Huỷ campaign chưa chạy — chỉ DRAFT hoặc SCHEDULED.
     * @param id - UUID campaign
     */
    @Post(':id/cancel')
    @RequirePermissions('flash-sale:schedule')
    @ApiOperation({ summary: 'Huỷ campaign chưa pre-warm (DRAFT/SCHEDULED → CANCELLED)' })
    cancel(@Param('id', ParseUUIDPipe) id: string) {
        return this.campaignService.cancel(id);
    }

    // ── PUBLIC reads ──────────────────────────────────────────────────

    /**
     * List campaigns public — buyer trang `/flash-sale` + admin dashboard filter.
     *
     * Default (không truyền `status`): ACTIVE + SCHEDULED + PRE_WARMING (sắp tới + đang chạy).
     * Custom: `?status=ENDED,CANCELLED&limit=50` — tách bằng dấu phẩy, parse + validate enum.
     *
     * @param query - `{ status?: 'ACTIVE,SCHEDULED', limit?: 1..100 }`
     * @throws {BadRequestException} nếu status filter không match enum nào
     */
    @Get()
    @Public()
    @ApiOperation({ summary: 'List campaigns (default: ACTIVE + SCHEDULED + PRE_WARMING)' })
    list(@Query() query: ListCampaignsQueryDto) {
        const limit = query.limit ?? 20;
        if (!query.status) {
            return this.campaignService.listActive(limit);
        }
        const statuses = query.status
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter((s): s is FlashSaleCampaignStatus =>
                Object.values(FlashSaleCampaignStatus).includes(s as FlashSaleCampaignStatus),
            );
        if (statuses.length === 0) {
            throw new BadRequestException({
                code: 'FLASH_SALE_INVALID_STATUS_FILTER',
                message: 'Status không hợp lệ',
            });
        }
        return this.campaignService.list({ statuses, limit });
    }

    /**
     * Detail campaign theo id hoặc slug — public endpoint.
     *
     * Smart stock source: ACTIVE → đọc Redis (realtime), khác → DB (snapshot).
     * Response có field `stockSource: 'redis' | 'db'` để FE biết.
     *
     * @param idOrSlug - UUID hoặc slug kebab-case
     */
    @Get(':idOrSlug')
    @Public()
    @ApiOperation({ summary: 'Detail campaign — đọc stock từ Redis nếu ACTIVE' })
    detail(@Param('idOrSlug') idOrSlug: string) {
        return this.campaignService.getDetail(idOrSlug);
    }
}
