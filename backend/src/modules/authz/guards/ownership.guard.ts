import { CanActivate, ExecutionContext, Injectable, ForbiddenException, Type } from '@nestjs/common';
import { Reflector, ModuleRef } from '@nestjs/core';
import { Request } from 'express';
import { RESOURCE_TYPE_KEY } from '../decorators/check-ownership.decorator';
import { OwnershipStrategy } from '../strategies/ownership/ownership.strategy';
import { ProductOwnershipStrategy } from '../strategies/ownership/product-ownership.strategy';
import { ShopOwnershipStrategy } from '../strategies/ownership/shop-ownership.strategy';

@Injectable()
export class OwnershipGuard implements CanActivate {
    private strategies: Map<string, OwnershipStrategy> = new Map();

    constructor(
        private reflector: Reflector,
        private moduleRef: ModuleRef,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const resourceType = this.reflector.getAllAndOverride<string>(RESOURCE_TYPE_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);

        if (!resourceType) {
            return true; // Nếu không yêu cầu check ownership -> bỏ qua
        }

        const request = context.switchToHttp().getRequest<Request>();
        const user = request.user;

        if (!user) {
            throw new ForbiddenException('Tài khoản chưa đăng nhập');
        }

        // ADMIN có quyền ghi đè tất cả (có thể sửa/xóa mọi record)
        if (user.role === 'ADMIN') {
            return true;
        }

        // Lấy resourceId từ param (luôn giả định param chứa id, vd: `/:id`)
        const paramId = request.params.id;
        const resourceId = Array.isArray(paramId) ? paramId[0] : paramId;

        if (!resourceId) {
            throw new ForbiddenException('Thiếu ID tài nguyên để kiểm tra ownership');
        }

        const strategy = this.getStrategy(resourceType);
        if (!strategy) {
            throw new ForbiddenException(`Chưa cấu hình Ownership Strategy cho tài nguyên: ${resourceType}`);
        }

        const isOwner = await strategy.checkOwnership(user.id, resourceId);
        if (!isOwner) {
            throw new ForbiddenException('Bạn không có quyền sở hữu tài nguyên này');
        }

        return true;
    }

    private getStrategy(resourceType: string): OwnershipStrategy | undefined {
        if (this.strategies.has(resourceType)) {
            return this.strategies.get(resourceType);
        }

        let strategyClass: Type<OwnershipStrategy>;
        switch (resourceType) {
            case 'product':
                strategyClass = ProductOwnershipStrategy;
                break;
            case 'shop':
                strategyClass = ShopOwnershipStrategy;
                break;
            default:
                return undefined;
        }

        // Giải quyết dependency injection qua ModuleRef để Strategy có thể autowire PrismaService
        const strategy = this.moduleRef.get<OwnershipStrategy>(strategyClass, { strict: false });
        this.strategies.set(resourceType, strategy);
        return strategy;
    }
}
