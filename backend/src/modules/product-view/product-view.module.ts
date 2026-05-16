import { Module } from '@nestjs/common';
import { OutboxModule } from '@modules/outbox/outbox.module';
import { ProductViewService } from './product-view.service';
import { ProductViewRepository } from './product-view.repository';
import { ProductViewAdminController } from './controllers/product-view-admin.controller';
import { ProductViewConsumer } from './consumers/product-view.consumer';

// MessagingModule là @Global() (xem backend/src/modules/messaging/messaging.module.ts)
// → AmqpConnection + ProcessedEventService auto-available, không cần import.
//
// Phase 11.5: import OutboxModule để ProductViewConsumer emit `product-view.updated`
// outbox event sau rebuild (fix race Gap 2 với SearchSyncConsumer).
@Module({
    imports: [OutboxModule],
    providers: [ProductViewService, ProductViewRepository, ProductViewConsumer],
    controllers: [ProductViewAdminController],
    exports: [ProductViewService, ProductViewRepository],
})
export class ProductViewModule {}
