import { Injectable, Logger } from '@nestjs/common';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { BaseConsumer } from 'src/modules/messaging/consumers/base-consumer';
import { ProcessedEventService } from 'src/modules/messaging/consumers/processed-event.service';
import { OUTBOX_AGGREGATE_TYPES } from 'src/modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from 'src/modules/outbox/outbox-writer.service';
import {
    REVIEW_DLX_EXCHANGE,
    REVIEW_EVENTS_EXCHANGE,
    REVIEW_ROUTING_KEYS,
} from 'src/modules/review/constants/review-events';
import {
    FLASH_SALE_DLX_EXCHANGE,
    FLASH_SALE_EVENTS_EXCHANGE,
    FLASH_SALE_ROUTING_KEYS,
} from 'src/modules/flash-sale/constants/flash-sale-events';
import {
    PRODUCT_DLX_EXCHANGE,
    PRODUCT_EVENTS_EXCHANGE,
    PRODUCT_ROUTING_KEYS,
} from 'src/modules/product/constants/product-events';
import {
    INVENTORY_DLX_EXCHANGE,
    INVENTORY_EVENTS_EXCHANGE,
    INVENTORY_ROUTING_KEYS,
} from 'src/modules/stock/constants/inventory-events';
import { PRODUCT_VIEW_ROUTING_KEYS } from '../constants/product-view-events';
import { ProductViewService } from '../product-view.service';

// ============================================================================
// ProductViewConsumer — Phase 5.6 Slice 3b.
//
// Subscribe các domain event ảnh hưởng đến ProductView read-model:
//   product.{created,updated,deleted}              → rebuild / markDeleted
//   inventory.changed                              → applyStockUpdate
//   rating.aggregated (review domain)              → applyRatingUpdate
//   flash_sale.{item.added,item.removed}           → rebuild (single product)
//   flash_sale.campaign.{activated,ended}          → rebuild (mỗi product trong campaign)
//
// Mỗi handler trong cùng pattern: BaseConsumer.dispatch wrap business handler
// trong dedup tx + Nack(false) → DLX nếu fail. ProductViewService.rebuild là
// idempotent (INSERT … ON CONFLICT DO UPDATE) nên retry an toàn.
//
// Campaign handler (activated/ended) loop qua affectedProductIds + catch lỗi
// từng product để 1 product fail không nuốt cả batch. Phần fail-record route
// về DLX vẫn xảy ra nếu toàn bộ handler throw — ở đây swallow per-product.
//
// Phase 11.5 — Fix Gap 2 (race với SearchSyncConsumer): sau khi rebuild/markDeleted
// commit thành công trong dispatch tx, emit outbox event `product-view.updated`
// (Option A — atomic). SearchSyncConsumer subscribe stream này thay vì write-side
// `product.created` → guarantee view đã sẵn sàng trước khi index ES.
// ============================================================================

interface ProductPayload {
    productId: string;
}
interface InventoryPayload {
    skuId: string;
    productId: string;
}
interface FlashSaleItemPayload {
    campaignId: string;
    skuId: string;
    productId: string;
}
interface FlashSaleCampaignPayload {
    campaignId: string;
    affectedProductIds: string[];
}
interface RatingAggregatedPayload {
    productId: string;
    avgRating: number | string | null;
    reviewCount: number;
}

@Injectable()
export class ProductViewConsumer extends BaseConsumer {
    protected readonly consumerName = 'product-view';
    private readonly log = new Logger(ProductViewConsumer.name);

    constructor(
        prisma: PrismaService,
        processedEvents: ProcessedEventService,
        private readonly svc: ProductViewService,
        private readonly outbox: OutboxWriterService,
    ) {
        super(prisma, processedEvents);
    }

    /**
     * Phase 11.5 — emit `product-view.updated` outbox event trong cùng tx dispatch
     * (atomic với rebuild/markDeleted). SearchSyncConsumer subscribe stream này
     * → happens-after view đã commit → fix race (Gap 2).
     */
    private async emitViewUpdated(tx: Prisma.TransactionClient, productId: string): Promise<void> {
        await this.outbox.writeEvent(tx, {
            aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT_VIEW,
            aggregateId: productId,
            eventType: PRODUCT_VIEW_ROUTING_KEYS.UPDATED,
            payload: { productId },
        });
    }

    @RabbitSubscribe({
        exchange: PRODUCT_EVENTS_EXCHANGE,
        routingKey: PRODUCT_ROUTING_KEYS.CREATED,
        queue: 'product-view.product-created.q',
        queueOptions: { deadLetterExchange: PRODUCT_DLX_EXCHANGE, durable: true },
    })
    async onProductCreated(payload: ProductPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            await this.svc.rebuild(p.productId, tx);
            await this.emitViewUpdated(tx, p.productId);
        });
    }

    @RabbitSubscribe({
        exchange: PRODUCT_EVENTS_EXCHANGE,
        routingKey: PRODUCT_ROUTING_KEYS.UPDATED,
        queue: 'product-view.product-updated.q',
        queueOptions: { deadLetterExchange: PRODUCT_DLX_EXCHANGE, durable: true },
    })
    async onProductUpdated(payload: ProductPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            await this.svc.rebuild(p.productId, tx);
            await this.emitViewUpdated(tx, p.productId);
        });
    }

    @RabbitSubscribe({
        exchange: PRODUCT_EVENTS_EXCHANGE,
        routingKey: PRODUCT_ROUTING_KEYS.DELETED,
        queue: 'product-view.product-deleted.q',
        queueOptions: { deadLetterExchange: PRODUCT_DLX_EXCHANGE, durable: true },
    })
    async onProductDeleted(payload: ProductPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            await this.svc.markDeleted(p.productId, tx);
            // View vẫn emit `product-view.updated` (không cần routing key riêng cho delete)
            // → SearchSync.upsertProduct detect view.deleted=1 → auto-delete khỏi ES.
            await this.emitViewUpdated(tx, p.productId);
        });
    }

    @RabbitSubscribe({
        exchange: INVENTORY_EVENTS_EXCHANGE,
        routingKey: INVENTORY_ROUTING_KEYS.CHANGED,
        queue: 'product-view.inventory-changed.q',
        queueOptions: { deadLetterExchange: INVENTORY_DLX_EXCHANGE, durable: true },
    })
    async onInventoryChanged(payload: InventoryPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            await this.svc.applyStockUpdate(p.productId);
            await this.emitViewUpdated(tx, p.productId);
        });
    }

    @RabbitSubscribe({
        exchange: REVIEW_EVENTS_EXCHANGE,
        routingKey: REVIEW_ROUTING_KEYS.AGGREGATED,
        queue: 'product-view.rating-aggregated.q',
        queueOptions: { deadLetterExchange: REVIEW_DLX_EXCHANGE, durable: true },
    })
    async onRatingAggregated(payload: RatingAggregatedPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            const avg = p.avgRating !== null && p.avgRating !== undefined ? new Prisma.Decimal(p.avgRating) : null;
            await this.svc.applyRatingUpdate(p.productId, avg, p.reviewCount);
            await this.emitViewUpdated(tx, p.productId);
        });
    }

    @RabbitSubscribe({
        exchange: FLASH_SALE_EVENTS_EXCHANGE,
        routingKey: FLASH_SALE_ROUTING_KEYS.ITEM_ADDED,
        queue: 'product-view.flash-item-added.q',
        queueOptions: { deadLetterExchange: FLASH_SALE_DLX_EXCHANGE, durable: true },
    })
    async onFlashSaleItemAdded(payload: FlashSaleItemPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            await this.svc.rebuild(p.productId, tx);
            await this.emitViewUpdated(tx, p.productId);
        });
    }

    @RabbitSubscribe({
        exchange: FLASH_SALE_EVENTS_EXCHANGE,
        routingKey: FLASH_SALE_ROUTING_KEYS.ITEM_REMOVED,
        queue: 'product-view.flash-item-removed.q',
        queueOptions: { deadLetterExchange: FLASH_SALE_DLX_EXCHANGE, durable: true },
    })
    async onFlashSaleItemRemoved(payload: FlashSaleItemPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            await this.svc.rebuild(p.productId, tx);
            await this.emitViewUpdated(tx, p.productId);
        });
    }

    @RabbitSubscribe({
        exchange: FLASH_SALE_EVENTS_EXCHANGE,
        routingKey: FLASH_SALE_ROUTING_KEYS.CAMPAIGN_ACTIVATED,
        queue: 'product-view.flash-campaign-activated.q',
        queueOptions: { deadLetterExchange: FLASH_SALE_DLX_EXCHANGE, durable: true },
    })
    async onFlashSaleCampaignActivated(
        payload: FlashSaleCampaignPayload,
        raw: ConsumeMessage,
    ): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            // Loop qua từng product — swallow lỗi per-product để 1 row hỏng
            // không nuốt cả batch (toàn bộ campaign coi như fail → DLX).
            for (const productId of p.affectedProductIds) {
                try {
                    await this.svc.rebuild(productId, tx);
                    await this.emitViewUpdated(tx, productId);
                } catch (e) {
                    this.log.warn(`rebuild ${productId} failed: ${String(e)}`);
                }
            }
        });
    }

    @RabbitSubscribe({
        exchange: FLASH_SALE_EVENTS_EXCHANGE,
        routingKey: FLASH_SALE_ROUTING_KEYS.CAMPAIGN_ENDED,
        queue: 'product-view.flash-campaign-ended.q',
        queueOptions: { deadLetterExchange: FLASH_SALE_DLX_EXCHANGE, durable: true },
    })
    async onFlashSaleCampaignEnded(payload: FlashSaleCampaignPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch(payload, raw, async (p, tx) => {
            for (const productId of p.affectedProductIds) {
                try {
                    await this.svc.rebuild(productId, tx);
                    await this.emitViewUpdated(tx, productId);
                } catch (e) {
                    this.log.warn(`rebuild ${productId} failed: ${String(e)}`);
                }
            }
        });
    }
}
