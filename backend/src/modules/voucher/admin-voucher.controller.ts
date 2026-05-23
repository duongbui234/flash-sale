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
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { VoucherService } from './voucher.service';
import { CreateAdminVoucherDto } from './dto/create-admin-voucher.dto';
import { UpdateVoucherDto } from './dto/update-voucher.dto';
import { ListVouchersDto } from './dto/list-vouchers.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@Controller('admin/vouchers')
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class AdminVoucherController {
    constructor(private readonly voucher: VoucherService) {}

    @Post()
    @RequirePermissions(PERMISSIONS.VOUCHER.CREATE_PLATFORM)
    create(@Req() req: Request, @Body() dto: CreateAdminVoucherDto) {
        const adminId = (req.user as AuthenticatedUser).id;
        return this.voucher.createAdminVoucher(adminId, dto);
    }

    @Get()
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_PLATFORM)
    list(@Query() q: ListVouchersDto) {
        return this.voucher.listAllAdmin(q);
    }

    @Patch(':id')
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_PLATFORM)
    update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVoucherDto) {
        return this.voucher.updateAdmin(id, dto);
    }

    @Delete(':id')
    @RequirePermissions(PERMISSIONS.VOUCHER.MANAGE_PLATFORM)
    async remove(@Param('id', ParseUUIDPipe) id: string) {
        await this.voucher.softDeleteAdmin(id);
        return { ok: true };
    }

    @Get(':id/audit')
    @RequirePermissions(PERMISSIONS.VOUCHER.AUDIT)
    audit(@Param('id', ParseUUIDPipe) id: string) {
        return this.voucher.auditAdmin(id);
    }
}
