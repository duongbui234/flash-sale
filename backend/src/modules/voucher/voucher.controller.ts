import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { VoucherService } from './voucher.service';
import { ListVouchersDto } from './dto/list-vouchers.dto';
import { ListMyVouchersDto } from './dto/list-my-vouchers.dto';
import { ClaimVoucherDto } from './dto/claim-voucher.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@Controller('vouchers')
export class VoucherController {
    constructor(private readonly voucher: VoucherService) {}

    @Get()
    list(@Query() dto: ListVouchersDto) {
        return this.voucher.listPublic(dto);
    }

    @Get('my')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.VOUCHER.READ)
    listMy(@Req() req: Request, @Query() dto: ListMyVouchersDto) {
        return this.voucher.listMy((req.user as AuthenticatedUser).id, dto);
    }

    @Get(':code')
    getOne(@Param('code') code: string) {
        return this.voucher.getByCode(code);
    }

    @Post('claim')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.VOUCHER.CLAIM)
    claim(@Req() req: Request, @Body() dto: ClaimVoucherDto) {
        return this.voucher.claim((req.user as AuthenticatedUser).id, dto.code);
    }
}
