import {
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
    ForbiddenException,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { PrismaService } from 'src/core/database/prisma.service';
import { VoucherService } from './voucher.service';
import { CreateSellerVoucherDto } from './dto/create-seller-voucher.dto';
import { UpdateVoucherDto } from './dto/update-voucher.dto';
import { ListVouchersDto } from './dto/list-vouchers.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@Controller('dashboard/vouchers')
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class SellerVoucherController {
    constructor(
        private readonly voucher: VoucherService,
        private readonly prisma: PrismaService,
    ) {}

    @Post()
    @RequirePermissions(PERMISSIONS.VOUCHER.CREATE_SHOP)
    async create(@Req() req: Request, @Body() dto: CreateSellerVoucherDto) {
        const userId = (req.user as AuthenticatedUser).id;
        const shop = await this.prisma.shop.findFirst({ where: { ownerId: userId } });
        if (!shop) throw new ForbiddenException('Chưa có shop');
        return this.voucher.createSellerVoucher(userId, shop.id, dto);
    }

    @Get()
    @RequirePermissions(PERMISSIONS.VOUCHER.READ)
    async list(@Req() req: Request, @Query() q: ListVouchersDto) {
        const userId = (req.user as AuthenticatedUser).id;
        const shop = await this.prisma.shop.findFirst({ where: { ownerId: userId } });
        if (!shop) return { items: [], nextCursor: null };
        return this.voucher.listOwnerVouchers(shop.id, {
            cursor: q.cursor,
            limit: q.limit,
            includeInactive: true,
        });
    }

    @Patch(':id')
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_SHOP)
    update(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVoucherDto) {
        const userId = (req.user as AuthenticatedUser).id;
        return this.voucher.updateVoucherForOwner(id, userId, dto);
    }

    @Delete(':id')
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_SHOP)
    async remove(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
        const userId = (req.user as AuthenticatedUser).id;
        await this.voucher.softDeleteVoucherForOwner(id, userId);
        return { ok: true };
    }

    @Get(':id/stats')
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_SHOP)
    stats(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
        const userId = (req.user as AuthenticatedUser).id;
        return this.voucher.statsForOwner(id, userId);
    }
}
