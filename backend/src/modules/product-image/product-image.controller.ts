import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { Public } from 'src/common/decorators/public.decorator';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { ProductImageService } from './product-image.service';
import { CreateProductImageDto } from './dto/create-product-image.dto';

/**
 * Phase 5.7 — Product Image controller.
 *
 * Routing: `/products/:productId/images` (nested dưới resource Product).
 *
 * Auth model:
 *   - GET  → @Public() (anonymous catalog browsing).
 *   - POST/PATCH/DELETE → JWT global guard + product:image:manage permission.
 *     Service tự assert ownership (shop.ownerId === user.id) thay vì
 *     OwnershipGuard vì :productId nằm trong param khác `:id` mà
 *     OwnershipGuard hard-code lookup `request.params.id`.
 */
@ApiTags('ProductImage')
@Controller('products/:productId/images')
export class ProductImageController {
    constructor(private readonly service: ProductImageService) {}

    @Get()
    @Public()
    @ApiOperation({ summary: 'Liệt kê ảnh của 1 product (public)' })
    @ResponseMessage('Lấy danh sách ảnh sản phẩm thành công')
    @ApiResponse({ status: 200, description: 'Danh sách ảnh' })
    @ApiResponse({ status: 404, description: 'Không tìm thấy sản phẩm' })
    list(@Param('productId') productId: string) {
        return this.service.list(productId);
    }

    @Post()
    @UseGuards(PoliciesGuard)
    @RequirePermissions(PERMISSIONS.PRODUCT_IMAGE.MANAGE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Thêm ảnh cho product (SELLER, owner-only)' })
    @ResponseMessage('Thêm ảnh sản phẩm thành công')
    @ApiResponse({ status: 201, description: 'Đã thêm ảnh' })
    @ApiResponse({ status: 403, description: 'Không phải owner của shop' })
    create(@Param('productId') productId: string, @Body() dto: CreateProductImageDto, @Req() req: Request) {
        return this.service.create(productId, dto, req.user!);
    }

    @Patch(':imageId/main')
    @UseGuards(PoliciesGuard)
    @RequirePermissions(PERMISSIONS.PRODUCT_IMAGE.MANAGE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Đánh dấu ảnh chính cho product (SELLER, owner-only)' })
    @ResponseMessage('Đặt ảnh chính thành công')
    setMain(@Param('productId') productId: string, @Param('imageId') imageId: string, @Req() req: Request) {
        return this.service.setMain(productId, imageId, req.user!);
    }

    @Delete(':imageId')
    @UseGuards(PoliciesGuard)
    @RequirePermissions(PERMISSIONS.PRODUCT_IMAGE.MANAGE)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Xoá ảnh khỏi product (SELLER, owner-only)' })
    @ResponseMessage('Xoá ảnh sản phẩm thành công')
    remove(@Param('productId') productId: string, @Param('imageId') imageId: string, @Req() req: Request) {
        return this.service.delete(productId, imageId, req.user!);
    }
}
