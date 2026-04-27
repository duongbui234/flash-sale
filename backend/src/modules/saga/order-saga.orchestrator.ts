import { Injectable, Logger } from '@nestjs/common';
import { ICommand, IEvent, Saga, ofType } from '@nestjs/cqrs';
import { catchError, EMPTY, from, mergeMap, Observable, of } from 'rxjs';
import { OrderPlacedEvent } from '@modules/order/events/order-placed.event';
import { SagaStateRepository } from './saga-state.repository';

// ============================================================================
// OrderSagaOrchestrator — track lifecycle của Order qua các step Saga.
//
// Phase 7: chỉ saga "OrderPlaced" với step duy nhất "order_placed" (record state).
// Phase 8: thêm @Saga listen OrderTransitionedEvent (PAID) → advance
//          step "payment_charged" + dispatch ConfirmPaymentCommand.
// Phase 9: thêm step "flash_sale_verified" cho flash sale flow.
//
// @Saga decorator của @nestjs/cqrs map Observable<IEvent> → Observable<ICommand>.
// CommandBus tự subscribe + dispatch command. Phase 7 không dispatch — return EMPTY.
//
// Tham khảo: https://docs.nestjs.com/recipes/cqrs#sagas
// ============================================================================

@Injectable()
export class OrderSagaOrchestrator {
    private readonly logger = new Logger(OrderSagaOrchestrator.name);

    constructor(private readonly sagaRepo: SagaStateRepository) {}

    /**
     * Saga handler cho OrderPlacedEvent — start SagaState row.
     * Pure side-effect, không dispatch command (return EMPTY observable).
     *
     * RxJS pattern:
     *   ofType filter event class → mergeMap async handler → catchError log + EMPTY
     */
    @Saga()
    orderPlaced$ = (events$: Observable<IEvent>): Observable<ICommand> => {
        return events$.pipe(
            ofType(OrderPlacedEvent),
            mergeMap((event) =>
                from(this.handleOrderPlaced(event)).pipe(
                    catchError((err) => {
                        this.logger.error(
                            `Saga handler "orderPlaced" failed for orderId=${event.payload.orderId}`,
                            (err as Error).stack,
                        );
                        return of(null); // swallow error — saga subscription survive
                    }),
                ),
            ),
            // Filter null (no-op) commands. Phase 8 sẽ map sang ConfirmPaymentCommand etc.
            mergeMap((cmd) => (cmd === null ? EMPTY : of(cmd))),
        );
    };

    /**
     * Handler async — record SagaState. Idempotent: nếu saga đã tồn tại với
     * cùng aggregateId, log warning (rare race) nhưng không throw.
     */
    private async handleOrderPlaced(event: OrderPlacedEvent): Promise<ICommand | null> {
        const existing = await this.sagaRepo.findByAggregate('OrderPlaced', event.payload.orderId);
        if (existing) {
            this.logger.warn(
                `OrderPlaced saga đã tồn tại cho orderId=${event.payload.orderId} (sagaId=${existing.id}) — skip`,
            );
            return null;
        }

        await this.sagaRepo.start({
            sagaType: 'OrderPlaced',
            aggregateId: event.payload.orderId,
            currentStep: 'order_placed',
            payload: {
                orderNumber: event.payload.orderNumber,
                groupId: event.payload.groupId,
                userId: event.payload.userId,
                shopId: event.payload.shopId,
                shopName: event.payload.shopName,
                totalPrice: event.payload.totalPrice,
                currencyCode: event.payload.currencyCode,
                itemCount: event.payload.items.length,
                occurredAt: event.payload.occurredAt.toISOString(),
            },
        });

        return null; // Phase 7 không dispatch command
    }
}
