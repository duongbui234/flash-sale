import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ProductRepository } from './product.repository';
import { CreateAttributeDto, CreateProductDto, CreateSkuDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { UpdateSkuDto } from './dto/update-sku.dto';
import { PrismaService } from 'src/core/database/prisma.service';
import { Role } from 'src/shared/constants/role.constant';

@Injectable()
export class ProductService {
    constructor(
        private readonly productRepository: ProductRepository,
        private readonly prisma: PrismaService,
    ) {}

    async create(data: CreateProductDto, user: { id: string; role: string }) {
        let shopId: string;

        if (user.role === Role.SELLER) {
            // SELLER: auto-resolve shopId từ ownership
            const shop = await this.prisma.shop.findFirst({
                where: { ownerId: user.id, status: 1 },
            });
            if (!shop) {
                throw new ForbiddenException('Bạn chưa có cửa hàng');
            }
            shopId = shop.id;
        } else {
            // ADMIN: phải chỉ định shopId
            if (!data.shopId) {
                throw new BadRequestException('ADMIN phải chỉ định shopId');
            }
            // Verify shop tồn tại
            const shop = await this.prisma.shop.findUnique({
                where: { id: data.shopId },
            });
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

    async findOne(id: string) {
        const product = await this.productRepository.findOne(id);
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
