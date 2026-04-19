import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ShopRepository } from './shop.repository';
import { UpdateShopDto } from './dto/update-shop.dto';
import { RequestLogoUploadDto, ConfirmLogoDto } from './dto/logo-upload.dto';
import { ListShopsAdminDto } from './dto/list-shops-admin.dto';
import { MinioService } from 'src/core/storage/minio.service';
import { FILE_TYPE } from 'src/core/storage/minio.constants';
import { AuditService } from 'src/core/audit/audit.service';

// Invariant status: 1=Active, 0=Inactive, -1=Banned.
const STATUS = { ACTIVE: 1, INACTIVE: 0, BANNED: -1 } as const;

@Injectable()
export class ShopService {
    constructor(
        private readonly shopRepo: ShopRepository,
        private readonly minioService: MinioService,
        private readonly auditService: AuditService,
    ) {}

    // ============ SELLER ============

    async getMyShop(userId: string) {
        const shop = await this.shopRepo.findByOwnerId(userId);
        if (!shop) throw new NotFoundException('Bạn chưa có cửa hàng');
        return shop;
    }

    async updateMyShop(userId: string, dto: UpdateShopDto) {
        const shop = await this.shopRepo.findByOwnerId(userId);
        if (!shop) throw new NotFoundException('Bạn chưa có cửa hàng');
        if (shop.status === STATUS.BANNED) {
            throw new ForbiddenException('Shop của bạn đang bị tạm khoá, không thể cập nhật');
        }

        const updated = await this.shopRepo.updateShopInfo(shop.id, {
            name: dto.name ?? undefined,
            description: dto.description ?? undefined,
        });

        this.auditService.log({
            userId,
            action: 'shop.updated',
            entityType: 'Shop',
            entityId: shop.id,
            oldValue: { name: shop.name, description: shop.description },
            newValue: { name: updated.name, description: updated.description },
        });

        return updated;
    }

    async updateMyStatus(userId: string, status: number) {
        const shop = await this.shopRepo.findByOwnerId(userId);
        if (!shop) throw new NotFoundException('Bạn chưa có cửa hàng');
        if (shop.status === STATUS.BANNED) {
            throw new ForbiddenException('Shop của bạn đang bị tạm khoá');
        }
        if (shop.status === status) {
            // no-op — trả về shop hiện tại, không audit
            return shop;
        }

        const updated = await this.shopRepo.updateStatus(shop.id, status);
        this.auditService.log({
            userId,
            action: 'shop.status_changed',
            entityType: 'Shop',
            entityId: shop.id,
            oldValue: { status: shop.status },
            newValue: { status: updated.status },
        });
        return updated;
    }

    async requestLogoUpload(userId: string, dto: RequestLogoUploadDto) {
        const shop = await this.shopRepo.findByOwnerId(userId);
        if (!shop) throw new NotFoundException('Bạn chưa có cửa hàng');
        if (shop.status === STATUS.BANNED) {
            throw new ForbiddenException('Shop của bạn đang bị tạm khoá');
        }

        return this.minioService.generatePresignedPutUrl({
            type: FILE_TYPE.SHOP_LOGO,
            originalName: dto.originalName,
            mimeType: dto.mimeType,
            size: dto.size,
            checksum: dto.checksum,
            userId,
        });
    }

    async confirmLogoUpload(userId: string, dto: ConfirmLogoDto) {
        const shop = await this.shopRepo.findByOwnerId(userId);
        if (!shop) throw new NotFoundException('Bạn chưa có cửa hàng');
        if (shop.status === STATUS.BANNED) {
            throw new ForbiddenException('Shop của bạn đang bị tạm khoá');
        }

        // MinioService tự verify file trên storage + tạo FileReference gắn entityType=SHOP_LOGO, entityId=shopId.
        const confirmed = await this.minioService.confirmUpload({
            fileObjectId: dto.fileObjectId,
            entityType: FILE_TYPE.SHOP_LOGO,
            entityId: shop.id,
            userId,
        });

        const oldLogoUrl = shop.logoUrl;
        const updated = await this.shopRepo.updateShopInfo(shop.id, { logoUrl: confirmed.url });

        this.auditService.log({
            userId,
            action: 'shop.logo_updated',
            entityType: 'Shop',
            entityId: shop.id,
            oldValue: { logoUrl: oldLogoUrl },
            newValue: { logoUrl: confirmed.url },
        });

        return updated;
    }

    // ============ PUBLIC ============

    async getPublicShop(id: string) {
        const shop = await this.shopRepo.findPublicById(id);
        if (!shop) throw new NotFoundException('Shop không tồn tại hoặc đã ngừng hoạt động');
        return shop;
    }

    // ============ ADMIN ============

    async listShopsAdmin(dto: ListShopsAdminDto) {
        return this.shopRepo.listForAdmin({
            status: dto.status,
            ownerId: dto.ownerId,
            page: dto.page!,
            limit: dto.limit!,
        });
    }

    async banShop(id: string, adminId: string, reason: string) {
        const shop = await this.shopRepo.findById(id);
        if (!shop) throw new NotFoundException('Shop không tồn tại');
        if (shop.status === STATUS.BANNED) {
            throw new BadRequestException('Shop đã bị ban từ trước');
        }

        const updated = await this.shopRepo.updateStatus(id, STATUS.BANNED);
        this.auditService.log({
            userId: adminId,
            action: 'shop.banned',
            entityType: 'Shop',
            entityId: id,
            oldValue: { status: shop.status },
            newValue: { status: STATUS.BANNED, reason },
        });
        return updated;
    }

    async unbanShop(id: string, adminId: string) {
        const shop = await this.shopRepo.findById(id);
        if (!shop) throw new NotFoundException('Shop không tồn tại');
        if (shop.status !== STATUS.BANNED) {
            throw new BadRequestException('Shop hiện không ở trạng thái bị ban');
        }

        const updated = await this.shopRepo.updateStatus(id, STATUS.ACTIVE);
        this.auditService.log({
            userId: adminId,
            action: 'shop.unbanned',
            entityType: 'Shop',
            entityId: id,
            oldValue: { status: STATUS.BANNED },
            newValue: { status: STATUS.ACTIVE },
        });
        return updated;
    }
}
