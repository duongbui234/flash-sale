import { Module } from '@nestjs/common';
import { OutboxModule } from '@modules/outbox/outbox.module';
import { CategoryController } from './category.controller';
import { CategoryService } from './category.service';

@Module({
    imports: [OutboxModule],
    controllers: [CategoryController],
    providers: [CategoryService],
    exports: [CategoryService],
})
export class CategoryModule {}
