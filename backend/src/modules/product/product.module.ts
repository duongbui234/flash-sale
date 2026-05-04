import { Module } from '@nestjs/common';
import { ProductService } from './product.service';
import { ProductRepository } from './product.repository';
import { ProductController } from './product.controller';
import { ShopModule } from '../shop/shop.module';
import { CategoryModule } from '../category/category.module';

@Module({
    imports: [ShopModule, CategoryModule],
    controllers: [ProductController],
    providers: [ProductService, ProductRepository],
})
export class ProductModule {}
