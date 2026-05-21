import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { PRODUCT_ROUTING_KEYS } from '@modules/product/constants/product-events';
import { v7 as uuidv7 } from 'uuid';
import { ProductRepository } from './product.repository';
import { CreateAttributeDto, CreateProductDto, CreateSkuDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { UpdateSkuDto } from './dto/update-sku.dto';
import { ListProductsDto } from './dto/list-products.dto';
import { generateProductSlug } from './helpers/slug.helper';
import { ShopRepository } from '../shop/shop.repository';
import { CategoryService } from '../category/category.service';
import { Role } from 'src/shared/constants/role.constant';
import { decodeCursor, encodeCursor } from 'src/shared/utils/cursor';

@Injectable()
export class ProductService {
    constructor(
        private readonly productRepository: ProductRepository,
        private readonly shopRepository: ShopRepository,
        private readonly categoryService: CategoryService,
        private readonly prisma: PrismaService,
        private readonly outbox: OutboxWriterService,
    ) {}

    async create(data: CreateProductDto, user: { id: string; role: string }) {
        let shopId: string;

        if (user.role === Role.SELLER) {
            // SELLER: auto-resolve shopId từ ownership — phải là shop đang Active
            const shop = await this.shopRepository.findActiveByOwnerId(user.id);
            if (!shop) {
                throw new ForbiddenException('Bạn chưa có cửa hàng đang hoạt động');
            }
            shopId = shop.id;
        } else {
            // ADMIN: phải chỉ định shopId
            if (!data.shopId) {
                throw new BadRequestException('ADMIN phải chỉ định shopId');
            }
            // Verify shop tồn tại
            const shop = await this.shopRepository.findById(data.shopId);
            if (!shop) {
                throw new NotFoundException('Shop không tồn tại');
            }
            shopId = shop.id;
        }

        // Validate: SKU attributes phải khớp với declared attributes
        const declaredAttrNames = data.attributes.map((a) => a.name).sort();

        for (const sku of data.skus) {
            const skuAttrNames = Object.keys(sku.attributes).sort();
            if (JSON.stringify(skuAttrNames) !== JSON.stringify(declaredAttrNames)) {
                throw new BadRequestException(
                    `SKU "${sku.sku}" phải có đủ attributes: [${declaredAttrNames.join(', ')}]`,
                );
            }
        }

        // Phase 5.9: gen UUID v7 + slug client-side. UUID v7 vẫn timestamp-ordered
        // (cùng monotonic property như dbgenerated('uuid_generate_v7()')). Slug
        // derived từ id tail → guarantee unique không cần extra UPDATE round-trip.
        const productId = uuidv7();
        const slug = generateProductSlug(data.name, productId);

        // Atomic: tạo product + emit product.created outbox event trong 1 tx.
        // Phase 5.6 Slice 3a — Product-View consumer subscribe để rebuild snapshot.
        // Phase 11.5 — KHÔNG emit search.product.upserted ở đây nữa (race với
        // ProductView rebuild). SearchSyncConsumer giờ subscribe `product-view.updated`
        // do ProductViewConsumer phát SAU khi rebuild commit → happens-after.
        return this.prisma.$transaction(async (tx) => {
            const product = await this.productRepository.createInTx(tx, data, shopId, productId, slug);
            await this.outbox.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT_WRITE,
                aggregateId: product.id,
                eventType: PRODUCT_ROUTING_KEYS.CREATED,
                payload: { productId: product.id },
            });
            return product;
        });
    }

    async findAll(page: number, limit: number) {
        return this.productRepository.findAll(page, limit);
    }

    async findAllCursor(query: ListProductsDto) {
        const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
        const cursor = query.cursor ? decodeCursor(query.cursor) : null;
        if (query.cursor && !cursor) {
            throw new BadRequestException('Cursor không hợp lệ');
        }

        // Mở rộng filter category: khi user chọn 1 node, lấy luôn descendants qua closure table.
        let categoryIds: string[] | undefined;
        if (query.categoryId) {
            const descendantIds = await this.categoryService.getDescendantIds(query.categoryId);
            categoryIds = [query.categoryId, ...descendantIds];
        }

        const rows = await this.productRepository.findAllCursor(cursor, limit, { categoryIds });
        const hasMore = rows.length > limit;
        const items = hasMore ? rows.slice(0, limit) : rows;
        const tail = items[items.length - 1];
        const nextCursor = hasMore && tail ? encodeCursor({ id: tail.id, createdAt: tail.createdAt }) : null;

        return { items, nextCursor, hasMore };
    }

    /**
     * Search SKU theo tên product hoặc SKU code (autocomplete cho admin picker).
     * Empty `q` → trả top N SKU mới nhất để gợi ý.
     */
    async searchSkus(q: string | undefined, limit: number) {
        const safeLimit = Math.min(Math.max(limit ?? 20, 1), 50);
        const trimmed = q?.trim();
        return this.productRepository.searchSkus(trimmed || undefined, safeLimit);
    }

    async findOne(id: string) {
        // Public view — ẩn product khi shop không Active (cascade từ Phase 4.2).
        // Seller muốn xem/sửa product của shop Inactive dùng update/addSku/... (findOne raw ở dưới).
        const product = await this.productRepository.findOnePublic(id);
        if (!product) {
            throw new NotFoundException('Không tìm thấy sản phẩm');
        }
        return product;
    }

    // Phase 5.6 Slice 4: detail endpoint compose ProductView (root) + variants từ đây.
    async findAttributesAndSkus(id: string) {
        return this.productRepository.findAttributesAndSkus(id);
    }

    async update(id: string, data: UpdateProductDto) {
        const product = await this.productRepository.findOne(id);
        if (!product) {
            throw new NotFoundException('Không tìm thấy sản phẩm');
        }
        // Atomic: UPDATE product + emit product.updated outbox event trong 1 tx.
        // Phase 11.5 — search sync chain qua ProductViewConsumer.emitViewUpdated.
        return this.prisma.$transaction(async (tx) => {
            const updated = await this.productRepository.updateInTx(tx, id, data);
            await this.outbox.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT_WRITE,
                aggregateId: id,
                eventType: PRODUCT_ROUTING_KEYS.UPDATED,
                payload: { productId: id },
            });
            return updated;
        });
    }

    async softDelete(id: string) {
        const product = await this.productRepository.findOne(id);
        if (!product) {
            throw new NotFoundException('Không tìm thấy sản phẩm');
        }
        // Atomic: soft-delete SKUs + product + emit product.deleted outbox event trong 1 tx.
        // Phase 11.5 — ES delete chain qua ProductViewConsumer: markDeleted set
        // view.deleted=1 + emit product-view.updated → SearchSyncService.upsertProduct
        // detect deleted → DELETE doc ES.
        return this.prisma.$transaction(async (tx) => {
            const deleted = await this.productRepository.softDeleteInTx(tx, id);
            await this.outbox.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT_WRITE,
                aggregateId: id,
                eventType: PRODUCT_ROUTING_KEYS.DELETED,
                payload: { productId: id },
            });
            return deleted;
        });
    }

    async restore(id: string) {
        const product = await this.productRepository.findOne(id, { includeDeleted: true });
        if (!product) {
            throw new NotFoundException('Không tìm thấy sản phẩm');
        }
        return this.productRepository.restore(id);
    }

    async updateSku(productId: string, skuId: string, data: UpdateSkuDto) {
        const sku = await this.productRepository.findSkuByIdAndProduct(skuId, productId);
        if (!sku) throw new NotFoundException('SKU không tồn tại');
        return this.productRepository.updateSku(skuId, data);
    }

    async addAttribute(productId: string, data: CreateAttributeDto) {
        const product = await this.productRepository.findOne(productId);
        if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
        return this.productRepository.addAttribute(productId, data);
    }

    async addSku(productId: string, data: CreateSkuDto) {
        const product = await this.productRepository.findOne(productId);
        if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');

        // Validate: SKU attributes phải khớp với schema attributes của product
        const declaredAttrNames = product.attributes.map((a) => a.name).sort();
        const skuAttrNames = Object.keys(data.attributes).sort();
        if (JSON.stringify(skuAttrNames) !== JSON.stringify(declaredAttrNames)) {
            throw new BadRequestException(`SKU "${data.sku}" phải có đủ attributes: [${declaredAttrNames.join(', ')}]`);
        }

        return this.productRepository.addSku(productId, data);
    }
}
