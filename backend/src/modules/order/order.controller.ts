import {
    BadRequestException,
    Body,
    Controller,
    ForbiddenException,
    Get,
    NotFoundException,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    Query,
    Req,
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ResponseMessage } from 'src/common/decorators/response-message.decorator';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { UseIdempotency } from '@modules/idempotency/decorators/use-idempotency.decorator';
import { OrderStatus } from 'src/generated/prisma/client';

import { OrderService } from './order.service';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { ShipOrderDto } from './dto/ship-order.dto';
import { OrderListQueryDto, decodeCursor, encodeCursor } from './dto/order-list-query.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('Order')
@Controller('orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class OrderController {
    constructor(private readonly orderService: OrderService) {}

    // ─── BUYER ENDPOINTS ────────────────────────────────────────────

    @Get()
    @RequirePermissions('order:read')
    @ApiOperation({ summary: 'List orders của buyer (cursor pagination)' })
    @ApiResponse({ status: 200, description: '{ items, nextCursor, hasMore }' })
    async getMyOrders(@Query() query: OrderListQueryDto, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        const cursor = query.cursor ? decodeCursor(query.cursor) : null;
        if (query.cursor && !cursor) {
            throw new BadRequestException({
                code: 'INVALID_CURSOR',
                message: 'Cursor không hợp lệ — vui lòng dùng nextCursor từ response trước',
            });
        }

        const result = await this.orderService.getUserOrders(user.id, {
            cursor,
            limit: query.limit ?? 20,
            status: query.status,
        });

        return {
            items: result.data,
            hasMore: result.hasMore,
            nextCursor: result.nextCursor ? encodeCursor(result.nextCursor) : null,
        };
    }

    @Get(':id')
    @RequirePermissions('order:read')
    @ApiOperation({ summary: 'Chi tiết order — buyer hoặc seller của shop hoặc admin' })
    @ApiParam({ name: 'id', description: 'Order UUID' })
    async getOrder(@Param('id', new ParseUUIDPipe({ version: undefined })) orderId: string, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        const order = await this.orderService.getOrder(orderId);
        await this.assertCanRead(order, user);
        return order;
    }

    @Get(':id/timeline')
    @RequirePermissions('order:read')
    @ApiOperation({ summary: 'Lịch sử status transitions của order' })
    async getTimeline(@Param('id', new ParseUUIDPipe({ version: undefined })) orderId: string, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        const order = await this.orderService.getOrder(orderId);
        await this.assertCanRead(order, user);
        return this.orderService.getTimeline(orderId);
    }

    // ─── BUYER ACTIONS ──────────────────────────────────────────────

    @Post(':id/cancel')
    @RequirePermissions('order:update')
    @UseIdempotency()
    @ApiOperation({ summary: 'Buyer cancel order (PENDING|PAID → CANCELLED)' })
    @ApiResponse({ status: 200, description: '{ orderId, fromStatus, toStatus, version }' })
    @ApiResponse({ status: 400, description: 'Invalid transition (vd cancel order đã SHIPPED)' })
    @ApiResponse({ status: 403, description: 'Không phải buyer của order' })
    @ApiResponse({ status: 409, description: 'Concurrent transition (version mismatch)' })
    @ResponseMessage('Đã hủy đơn hàng')
    async cancel(
        @Param('id', new ParseUUIDPipe({ version: undefined })) orderId: string,
        @Body() dto: CancelOrderDto,
        @Req() req: Request,
    ) {
        const user = req.user as AuthenticatedUser;
        const order = await this.orderService.getOrder(orderId);
        this.assertIsBuyerOrAdmin(order, user);

        return this.orderService.transition({
            orderId,
            toStatus: OrderStatus.CANCELLED,
            changedBy: user.id,
            reason: dto.reason ?? 'user-cancel',
        });
    }

    // ─── SELLER ACTIONS ─────────────────────────────────────────────

    @Patch(':id/confirm')
    @RequirePermissions('order:update')
    @UseIdempotency()
    @ApiOperation({ summary: 'Seller xác nhận đơn (PAID → PROCESSING)' })
    @ResponseMessage('Đã xác nhận đơn hàng')
    async confirm(@Param('id', new ParseUUIDPipe({ version: undefined })) orderId: string, @Req() req: Request) {
        const user = req.user as AuthenticatedUser;
        const order = await this.orderService.getOrder(orderId);
        await this.assertIsSellerOrAdmin(order, user);

        return this.orderService.transition({
            orderId,
            toStatus: OrderStatus.PROCESSING,
            changedBy: user.id,
            reason: 'seller-confirm',
        });
    }

    @Patch(':id/ship')
    @RequirePermissions('order:update')
    @UseIdempotency()
    @ApiOperation({ summary: 'Seller giao đơn cho carrier (PROCESSING → SHIPPED)' })
    @ResponseMessage('Đã giao đơn cho vận chuyển')
    async ship(
        @Param('id', new ParseUUIDPipe({ version: undefined })) orderId: string,
        @Body() dto: ShipOrderDto,
        @Req() req: Request,
    ) {
        const user = req.user as AuthenticatedUser;
        const order = await this.orderService.getOrder(orderId);
        await this.assertIsSellerOrAdmin(order, user);

        return this.orderService.transition({
            orderId,
            toStatus: OrderStatus.SHIPPED,
            changedBy: user.id,
            reason: 'seller-ship',
            metadata: {
                trackingNumber: dto.trackingNumber,
                provider: dto.provider,
                note: dto.note,
            },
        });
    }

    // ─── DEV-ONLY STUB ──────────────────────────────────────────────

    /**
     * Dev stub — Phase 8 Payment chưa wire, dùng endpoint này để E2E test transition.
     * Trả 404 trong production — không leak attack surface.
     */
    @Post(':id/_dev/mark-paid')
    @RequirePermissions('order:update')
    @UseIdempotency()
    @ApiOperation({ summary: '[DEV ONLY] Force PENDING → PAID — defer Phase 8 wire payment provider' })
    async devMarkPaid(@Param('id', new ParseUUIDPipe({ version: undefined })) orderId: string, @Req() req: Request) {
        if (process.env['NODE_ENV'] === 'production') {
            throw new NotFoundException();
        }
        const user = req.user as AuthenticatedUser;
        if (user.role !== 'ADMIN') {
            throw new ForbiddenException({
                code: 'DEV_STUB_ADMIN_ONLY',
                message: 'Dev mark-paid chỉ admin được dùng',
            });
        }

        return this.orderService.transition({
            orderId,
            toStatus: OrderStatus.PAID,
            changedBy: 'SYSTEM:DEV',
            reason: 'dev-stub-mark-paid',
        });
    }

    // ─── Ownership helpers ──────────────────────────────────────────
    // Inline trong controller cho Step 13 đơn giản. Phase 14 có thể migrate
    // sang OwnershipGuard strategy pattern (giống Phase 3 ProductOwnership).

    /**
     * Read access: buyer (chính chủ) HOẶC seller của shop HOẶC admin.
     * Cần load shop.ownerId để check seller — query thêm nếu order chưa có.
     */
    private async assertCanRead(
        order: { userId: string | null; shopId: string },
        user: AuthenticatedUser,
    ): Promise<void> {
        if (user.role === 'ADMIN') return;
        if (order.userId === user.id) return; // buyer

        // Seller check — load Shop.ownerId qua service.
        const shop = await this.orderService.getShopOwner(order.shopId).catch(() => null);
        if (shop?.ownerId === user.id) return;

        throw new ForbiddenException({
            code: 'ORDER_ACCESS_DENIED',
            message: 'Bạn không có quyền xem order này',
        });
    }

    private assertIsBuyerOrAdmin(order: { userId: string | null }, user: AuthenticatedUser): void {
        if (user.role === 'ADMIN') return;
        if (order.userId === user.id) return;
        throw new ForbiddenException({
            code: 'ORDER_BUYER_ONLY',
            message: 'Chỉ buyer hoặc admin được thực hiện hành động này',
        });
    }

    private async assertIsSellerOrAdmin(order: { shopId: string }, user: AuthenticatedUser): Promise<void> {
        if (user.role === 'ADMIN') return;
        const shop = await this.orderService.getShopOwner(order.shopId).catch(() => null);
        if (shop?.ownerId === user.id) return;
        throw new ForbiddenException({
            code: 'ORDER_SELLER_ONLY',
            message: 'Chỉ seller của shop hoặc admin được thực hiện hành động này',
        });
    }
}
