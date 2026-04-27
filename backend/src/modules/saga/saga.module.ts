import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { SagaStateRepository } from './saga-state.repository';
import { OrderSagaOrchestrator } from './order-saga.orchestrator';

// ============================================================================
// SagaModule — orchestrator + state repository cho Saga choreography.
//
// CqrsModule cung cấp EventBus + CommandBus + @Saga discovery. SagaModule
// không cần @Global() vì orchestrator chỉ subscribe events qua @Saga decorator
// (auto-registered bởi CqrsModule), không phải inject vào module khác.
// ============================================================================

@Module({
    imports: [CqrsModule],
    providers: [SagaStateRepository, OrderSagaOrchestrator],
    exports: [SagaStateRepository], // export cho future module (vd Payment listen state)
})
export class SagaModule {}
