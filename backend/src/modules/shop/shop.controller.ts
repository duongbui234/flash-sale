import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { ShopService } from './shop.service';
import { UpdateShopDto } from './dto/update-shop.dto';
import { UpdateShopStatusDto } from './dto/update-shop-status.dto';
import { RequestLogoUploadDto, ConfirmLogoDto } from './dto/logo-upload.dto';
import { BanShopDto } from './dto/ban-shop.dto';
import { ListShopsAdminDto } from './dto/list-shops-admin.dto';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { Public } from 'src/common/decorators/public.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';

@ApiTags('Shop')
@Controller('shops')
export class ShopController {
    constructor(private readonly shopService: ShopService) {}

    // ============ SELLER: /shops/me/* ============

    @Get('me')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SHOP.READ)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Lấy cửa hàng của tôi (kể cả inactive)' })
    @ResponseMessage('Lấy cửa hàng thành công')
    getMyShop(@Req() req: Request) {
        return this.shopService.getMyShop(req.user!.id);
    }

    @Patch('me')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SHOP.UPDATE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Cập nhật thông tin shop của tôi' })
    @ResponseMessage('Cập nhật shop thành công')
    updateMyShop(@Req() req: Request, @Body() dto: UpdateShopDto) {
        return this.shopService.updateMyShop(req.user!.id, dto);
    }

    @Patch('me/status')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SHOP.UPDATE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Tạm đóng / mở lại shop (Active ↔ Inactive)' })
    @ResponseMessage('Đổi trạng thái shop thành công')
    updateMyStatus(@Req() req: Request, @Body() dto: UpdateShopStatusDto) {
        return this.shopService.updateMyStatus(req.user!.id, dto.status);
    }

    @Post('me/logo/upload-url')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SHOP.UPDATE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Xin presigned URL để upload logo shop' })
    requestLogoUpload(@Req() req: Request, @Body() dto: RequestLogoUploadDto) {
        return this.shopService.requestLogoUpload(req.user!.id, dto);
    }

    @Patch('me/logo/confirm')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SHOP.UPDATE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Xác nhận logo đã upload xong và gắn vào shop' })
    @ResponseMessage('Cập nhật logo thành công')
    confirmLogoUpload(@Req() req: Request, @Body() dto: ConfirmLogoDto) {
        return this.shopService.confirmLogoUpload(req.user!.id, dto);
    }

    // ============ ADMIN: /shops/admin/* ============
    // Đặt TRƯỚC route /:id để không bị match nhầm.

    @Get('admin/list')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SHOP.DELETE) // ADMIN-only — SELLER không có shop:delete
    @ApiBearerAuth()
    @ApiOperation({ summary: '[ADMIN] Liệt kê shop (kể cả inactive/banned)' })
    listShopsAdmin(@Query() dto: ListShopsAdminDto) {
        return this.shopService.listShopsAdmin(dto);
    }

    @Patch('admin/:id/ban')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SHOP.DELETE)
    @ApiBearerAuth()
    @ApiOperation({ summary: '[ADMIN] Ban shop (status = -1)' })
    @ResponseMessage('Đã ban shop')
    banShop(@Param('id') id: string, @Req() req: Request, @Body() dto: BanShopDto) {
        return this.shopService.banShop(id, req.user!.id, dto.reason);
    }

    @Patch('admin/:id/unban')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions(PERMISSIONS.SHOP.DELETE)
    @ApiBearerAuth()
    @ApiOperation({ summary: '[ADMIN] Gỡ ban shop (status -1 → 1)' })
    @ResponseMessage('Đã gỡ ban shop')
    unbanShop(@Param('id') id: string, @Req() req: Request) {
        return this.shopService.unbanShop(id, req.user!.id);
    }

    // ============ PUBLIC: /shops/:id ============

    @Get(':id')
    @Public()
    @ApiOperation({ summary: 'Xem shop công khai (chỉ trả shop Active)' })
    @ResponseMessage('Lấy thông tin shop thành công')
    getPublicShop(@Param('id') id: string) {
        return this.shopService.getPublicShop(id);
    }
}
