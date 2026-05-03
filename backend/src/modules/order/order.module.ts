import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { OutboxModule } from '@modules/outbox/outbox.module';
import { OrderService } from './order.service';
import { OrderRepository } from './order.repository';
import { OrderController } from './order.controller';
import { OrderExpiryService } from './order-expiry.service';
import { OrderStatsService } from './order-stats.service';
import { OrderAutoCompleteService } from './order-auto-complete.service';

// ============================================================================
// OrderModule — Order business logic + state machine + repository.
//
// Imports:
//   - CqrsModule: cung cấp EventBus DI cho transition() emit OrderTransitionedEvent
//   - OutboxModule: cung cấp OutboxWriterService cho transition() ghi outbox row
//   - StockModule: @Global() — không cần import explicit
//
// Step 13 sẽ thêm OrderController + DTOs cùng module này.
// ============================================================================

@Module({
    imports: [CqrsModule, OutboxModule],
    controllers: [OrderController],
    providers: [OrderService, OrderRepository, OrderExpiryService, OrderStatsService, OrderAutoCompleteService],
    exports: [OrderService, OrderStatsService],
})
export class OrderModule {}
