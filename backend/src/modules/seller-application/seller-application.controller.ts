import { Controller, Post, Body, UseGuards, Req, Patch, Param, Get } from '@nestjs/common';
import { SellerApplicationService } from './seller-application.service';
import { ApplySellerDto, RejectSellerDto } from './dto/seller-application.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PoliciesGuard } from '../authz/guards/policies.guard';
import { RequirePermissions } from '../authz/decorators/check-policies.decorator';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Seller Application')
@ApiBearerAuth()
@Controller('seller-application')
export class SellerApplicationController {
    constructor(private readonly sellerApplicationService: SellerApplicationService) {}

    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Nộp đơn đăng ký làm Seller' })
    @Post('apply')
    apply(@Req() req: Request, @Body() dto: ApplySellerDto) {
        return this.sellerApplicationService.apply(req.user!.id, dto);
    }

    @UseGuards(JwtAuthGuard)
    @ApiOperation({ summary: 'Lấy trạng thái đơn của tôi' })
    @Get('me')
    getMyApplication(@Req() req: Request) {
        return this.sellerApplicationService.getMyApplication(req.user!.id);
    }

    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SELLER_APPLICATION.READ)
    @ApiOperation({ summary: 'Lấy danh sách các đơn đang chờ duyệt (ADMIN)' })
    @Get('pending')
    getPending() {
        return this.sellerApplicationService.getPendingApplications();
    }

    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SELLER_APPLICATION.UPDATE)
    @ApiOperation({ summary: 'Duyệt đơn đăng ký Seller (ADMIN)' })
    @Patch(':id/approve')
    approve(@Param('id') id: string, @Req() req: Request) {
        return this.sellerApplicationService.approve(id, req.user!.id);
    }

    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SELLER_APPLICATION.UPDATE)
    @ApiOperation({ summary: 'Từ chối đơn đăng ký Seller (ADMIN)' })
    @Patch(':id/reject')
    reject(@Param('id') id: string, @Req() req: Request, @Body() dto: RejectSellerDto) {
        return this.sellerApplicationService.reject(id, req.user!.id, dto);
    }
}
