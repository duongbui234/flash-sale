import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';

import { CartService } from './cart.service';
import { CartValidationService } from './cart-validation.service';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import { UpdateCartItemDto } from './dto/update-cart-item.dto';
import { ToggleSelectDto } from './dto/toggle-select.dto';

/**
 * Shape of req.user set by JwtAuthGuard. Narrowed locally to avoid depending
 * on global augmentation — và cast 1 lần tại helper getUserId().
 */
interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('Cart')
@Controller('cart')
@ApiBearerAuth()
export class CartController {
    constructor(
        private readonly cartService: CartService,
        private readonly cartValidationService: CartValidationService,
    ) {}

    /** Centralize user extraction — tránh lặp lại cast ở mỗi handler */
    private getUserId(req: Request): string {
        return (req.user as AuthenticatedUser).id;
    }

    @Get()
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('cart:read')
    @ApiOperation({ summary: 'Lấy giỏ hàng hiện tại (gom nhóm theo shop)' })
    @ResponseMessage('Lấy giỏ hàng thành công')
    @ApiResponse({ status: 200, description: 'Thành công' })
    @ApiResponse({ status: 401, description: 'Unauthorized' })
    async getCart(@Req() req: Request) {
        return this.cartService.getCartSummary(this.getUserId(req));
    }

    @Get('validation')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('cart:read')
    @ApiOperation({
        summary: 'Re-validate giỏ hàng — chạy trước checkout để phát hiện SKU/Product/Shop/Stock/Price changes',
    })
    @ResponseMessage('Validate giỏ hàng thành công')
    @ApiResponse({
        status: 200,
        description:
            'ValidationResult: { ok, blocking[], warnings[], latestPrices }. ok=false khi có blocking; warnings không chặn checkout nhưng FE cần confirm user.',
    })
    @ApiResponse({ status: 401, description: 'Unauthorized' })
    async validateCart(@Req() req: Request) {
        return this.cartValidationService.validateCart(this.getUserId(req));
    }

    @Post('items')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('cart:create')
    @ApiOperation({ summary: 'Thêm sản phẩm vào giỏ (tự tăng nếu đã có)' })
    @ResponseMessage('Thêm vào giỏ hàng thành công')
    @ApiResponse({ status: 200, description: 'Thành công — trả về giỏ hàng cập nhật' })
    @ApiResponse({ status: 400, description: 'SKU/Product/Shop không hợp lệ hoặc quantity sai' })
    @ApiResponse({ status: 409, description: 'Hết hàng hoặc cart đã khóa' })
    async addItem(@Body() dto: AddCartItemDto, @Req() req: Request) {
        return this.cartService.addItem(this.getUserId(req), dto.skuId, dto.quantity);
    }

    @Patch('items/:id')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('cart:update')
    @ApiOperation({ summary: 'Cập nhật số lượng 1 item (optimistic lock)' })
    @ResponseMessage('Cập nhật giỏ hàng thành công')
    @ApiResponse({ status: 200, description: 'Thành công' })
    @ApiResponse({ status: 404, description: 'Item không tồn tại' })
    @ApiResponse({ status: 409, description: 'Version conflict hoặc hết hàng' })
    async updateQuantity(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCartItemDto, @Req() req: Request) {
        return this.cartService.updateItemQuantity(this.getUserId(req), id, dto.quantity, dto.expectedVersion);
    }

    @Patch('items/:id/select')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('cart:update')
    @ApiOperation({ summary: 'Tick/bỏ tick chọn item để chuẩn bị checkout' })
    @ResponseMessage('Cập nhật lựa chọn thành công')
    @ApiResponse({ status: 200, description: 'Thành công' })
    @ApiResponse({ status: 409, description: 'Version conflict' })
    async toggleSelect(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ToggleSelectDto, @Req() req: Request) {
        return this.cartService.toggleItemSelection(this.getUserId(req), id, dto.isSelected, dto.expectedVersion);
    }

    @Delete('items/:id')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('cart:delete')
    @ApiOperation({ summary: 'Xóa 1 item khỏi giỏ' })
    @ResponseMessage('Xóa sản phẩm khỏi giỏ thành công')
    @ApiResponse({ status: 200, description: 'Thành công' })
    @ApiResponse({ status: 404, description: 'Item không tồn tại' })
    async remove(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
        return this.cartService.removeItem(this.getUserId(req), id);
    }

    @Delete()
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('cart:delete')
    @ApiOperation({ summary: 'Xóa toàn bộ giỏ hàng' })
    @ResponseMessage('Đã xóa toàn bộ giỏ hàng')
    @ApiResponse({ status: 200, description: 'Thành công — trả về giỏ trống' })
    async clear(@Req() req: Request) {
        return this.cartService.clearCart(this.getUserId(req));
    }
}
