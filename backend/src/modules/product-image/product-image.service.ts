import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, ProductImage } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { Role } from 'src/shared/constants/role.constant';
import { CreateProductImageDto } from './dto/create-product-image.dto';

interface RequestUser {
    id: string;
    role: string;
}

/**
 * Phase 5.7 — ProductImage CRUD service.
 *
 * Ownership model:
 *   - Public list: anonymous OK (FE catalog renders thumbnail anywhere).
 *   - Mutating ops: SELLER chỉ được sửa ảnh của product thuộc shop mình SỞ HỮU
 *     (Shop.ownerId === user.id). ADMIN ghi đè (Role.ADMIN).
 *
 * Invariant "1 main per product":
 *   Partial unique index `ux_product_images_main` enforce ở DB. Service phải
 *   clear main cũ TRONG CÙNG TX trước khi promote main mới, nếu không sẽ
 *   23505 unique violation. Xem `create()` (nhánh isMain=true) + `setMain()`.
 */
@Injectable()
export class ProductImageService {
    private readonly logger = new Logger(ProductImageService.name);

    constructor(private readonly prisma: PrismaService) {}

    /**
     * Liệt kê ảnh public của 1 product (anonymous OK).
     * Order theo (position asc, createdAt asc) — position 0 sẽ luôn lên đầu.
     */
    async list(productId: string): Promise<ProductImage[]> {
        await this.ensureProductExists(productId);
        return this.prisma.productImage.findMany({
            where: { productId },
            orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        });
    }

    /**
     * Thêm 1 ảnh. Nếu isMain=true → clear main cũ trong cùng tx để tránh
     * vi phạm partial unique index `ux_product_images_main`.
     */
    async create(productId: string, dto: CreateProductImageDto, user: RequestUser): Promise<ProductImage> {
        await this.assertOwnership(productId, user);

        return this.prisma.$transaction(async (tx) => {
            if (dto.isMain) {
                // Clear main cũ trước khi insert main mới — partial unique sẽ reject
                // nếu chạy ngược thứ tự (insert main mới khi vẫn còn main cũ).
                await tx.productImage.updateMany({
                    where: { productId, isMain: true },
                    data: { isMain: false },
                });
            }
            return tx.productImage.create({
                data: {
                    productId,
                    url: dto.url,
                    alt: dto.alt ?? null,
                    position: dto.position ?? 0,
                    isMain: dto.isMain ?? false,
                },
            });
        });
    }

    /**
     * Promote 1 ảnh thành main. Cùng tx: bỏ main cũ rồi set main mới.
     * Idempotent: nếu image đã isMain=true vẫn pass (updateMany no-op).
     */
    async setMain(productId: string, imageId: string, user: RequestUser): Promise<ProductImage> {
        await this.assertOwnership(productId, user);
        const image = await this.prisma.productImage.findFirst({
            where: { id: imageId, productId },
        });
        if (!image) throw new NotFoundException('Không tìm thấy ảnh');

        return this.prisma.$transaction(async (tx) => {
            // Step 1: tất cả ảnh khác trong product → isMain=false (kể cả main cũ).
            await tx.productImage.updateMany({
                where: { productId, NOT: { id: imageId } },
                data: { isMain: false },
            });
            // Step 2: ảnh target → isMain=true. Sau khi step 1 chạy thì partial
            // unique index trống cho product này → insert/update an toàn.
            return tx.productImage.update({
                where: { id: imageId },
                data: { isMain: true },
            });
        });
    }

    /**
     * Xoá ảnh. KHÔNG xoá object trên MinIO ở slice này — Phase 5.7.5 sẽ wire
     * janitor cleanup. Hiện tại chỉ xoá row DB, FE assume ảnh không truy cập nữa.
     */
    async delete(productId: string, imageId: string, user: RequestUser): Promise<{ id: string }> {
        await this.assertOwnership(productId, user);
        const existing = await this.prisma.productImage.findFirst({
            where: { id: imageId, productId },
            select: { id: true },
        });
        if (!existing) throw new NotFoundException('Không tìm thấy ảnh');

        await this.prisma.productImage.delete({ where: { id: imageId } });
        return { id: imageId };
    }

    // ── Helpers ────────────────────────────────────────────

    private async ensureProductExists(productId: string): Promise<void> {
        const exists = await this.prisma.product.findFirst({
            where: { id: productId, deleted: 0 },
            select: { id: true },
        });
        if (!exists) throw new NotFoundException('Không tìm thấy sản phẩm');
    }

    /**
     * SELLER: phải là owner của shop chứa product. ADMIN: bypass.
     * Throw NotFound nếu product bị xoá để không leak existence cho non-owner.
     */
    private async assertOwnership(productId: string, user: RequestUser): Promise<void> {
        const product = await this.prisma.product.findFirst({
            where: { id: productId, deleted: 0 },
            select: { id: true, shop: { select: { ownerId: true } } },
        });
        if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');

        if (user.role === Role.ADMIN) return;
        if (product.shop.ownerId !== user.id) {
            throw new ForbiddenException('Bạn không có quyền chỉnh sửa ảnh của sản phẩm này');
        }
    }

    /**
     * Helper cho seeder / tooling: bulk insert images cho 1 product.
     * KHÔNG enforce ownership — chỉ dùng trong process internal (seed).
     * Dùng updateMany clear main cũ trước để giữ invariant 1-main-per-product.
     */
    async seedForProduct(
        productId: string,
        rows: Array<Pick<CreateProductImageDto, 'url' | 'alt' | 'position' | 'isMain'>>,
    ): Promise<Prisma.BatchPayload> {
        return this.prisma.productImage.createMany({
            data: rows.map((r) => ({
                productId,
                url: r.url,
                alt: r.alt ?? null,
                position: r.position ?? 0,
                isMain: r.isMain ?? false,
            })),
            skipDuplicates: true,
        });
    }
}
