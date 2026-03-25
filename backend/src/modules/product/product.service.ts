import { Injectable, NotFoundException } from '@nestjs/common';
import { ProductRepository } from './product.repository';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';

@Injectable()
export class ProductService {
    constructor(private readonly productRepository: ProductRepository) {}

    async create(data: CreateProductDto) {
        return this.productRepository.create(data);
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
}
