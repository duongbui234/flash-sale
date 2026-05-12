import { Module } from '@nestjs/common';
import { OutboxModule } from '@modules/outbox/outbox.module';
import { ProductService } from './product.service';
import { ProductRepository } from './product.repository';
import { ProductController } from './product.controller';
import { ShopModule } from '../shop/shop.module';
import { CategoryModule } from '../category/category.module';
import { ProductViewModule } from '../product-view/product-view.module';

@Module({
    imports: [ShopModule, CategoryModule, OutboxModule, ProductViewModule],
    controllers: [ProductController],
    providers: [ProductService, ProductRepository],
})
export class ProductModule {}
