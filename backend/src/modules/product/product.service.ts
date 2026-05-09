import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ProductRepository } from './product.repository';
import { CreateAttributeDto, CreateProductDto, CreateSkuDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { UpdateSkuDto } from './dto/update-sku.dto';
import { ListProductsDto } from './dto/list-products.dto';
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

        return this.productRepository.create(data, shopId);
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

    async update(id: string, data: UpdateProductDto) {
        const product = await this.productRepository.findOne(id);
        if (!product) {
            throw new NotFoundException('Không tìm thấy sản phẩm');
        }
        return this.productRepository.update(id, data);
    }

    async softDelete(id: string) {
        const product = await this.productRepository.findOne(id);
        if (!product) {
            throw new NotFoundException('Không tìm thấy sản phẩm');
        }
        return this.productRepository.softDelete(id);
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
