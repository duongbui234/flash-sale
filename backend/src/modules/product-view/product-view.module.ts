import { Module } from '@nestjs/common';
import { ProductViewService } from './product-view.service';
import { ProductViewRepository } from './product-view.repository';
import { ProductViewAdminController } from './controllers/product-view-admin.controller';
import { ProductViewConsumer } from './consumers/product-view.consumer';

// MessagingModule là @Global() (xem backend/src/modules/messaging/messaging.module.ts)
// → AmqpConnection + ProcessedEventService auto-available, không cần import.
@Module({
    providers: [ProductViewService, ProductViewRepository, ProductViewConsumer],
    controllers: [ProductViewAdminController],
    exports: [ProductViewService, ProductViewRepository],
})
export class ProductViewModule {}
