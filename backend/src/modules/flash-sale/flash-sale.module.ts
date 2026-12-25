import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { OutboxModule } from '@modules/outbox/outbox.module';
import { isWorkerOff } from 'src/common/workers-off';

import { FlashSaleCampaignController } from './campaign/flash-sale-campaign.controller';
import { FlashSaleCampaignRepository } from './campaign/flash-sale-campaign.repository';
import { FlashSaleCampaignService } from './campaign/flash-sale-campaign.service';
import { FlashSaleQueueController } from './queue/flash-sale-queue.controller';
import { FlashSaleQueueService } from './queue/flash-sale-queue.service';
import { FlashSaleOrderController } from './order/flash-sale-order.controller';
import { FlashSaleInventorySyncService } from './order/flash-sale-inventory-sync.service';
import { FlashSaleOrderService } from './order/flash-sale-order.service';
import { FlashSaleReconcileService } from './workers/flash-sale-reconcile.service';
import { FlashSaleProcessor } from './workers/flash-sale.processor';
import { FlashSaleGateway } from './realtime/flash-sale.gateway';
import { FlashSaleLuaLoader } from './helpers/flash-sale-lua-loader';
import { FLASH_SALE_QUEUE } from './flash-sale.constants';
import { FlashSaleMetrics } from './flash-sale.metrics';
import { FlashSaleMetricsScheduler } from './flash-sale-metrics.scheduler';

// ============================================================================
// FlashSaleModule — tổ hợp Phase 9.
//
// Kiến trúc:
//   campaign/  → admin lifecycle + public reads
//   queue/     → virtual queue (join + position)
//   order/     → checkout (Lua + DB tx + compensation)
//   workers/   → BullMQ processor (prewarm/activate/end/process-batch) + reconcile
//   realtime/  → Socket.IO gateway
//   helpers/   → redis-keys, lua-loader, state-machine
//
// BullMQ connection global đã set trong JobsModule.forRootAsync — chỉ cần
// registerQueue cho name 'flash-sale' ở đây.
// ============================================================================

@Module({
    imports: [
        OutboxModule,
        BullModule.registerQueue({
            name: FLASH_SALE_QUEUE,
            defaultJobOptions: {
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
                removeOnComplete: { count: 100, age: 24 * 3600 },
                removeOnFail: { count: 50, age: 7 * 24 * 3600 },
            },
        }),
    ],
    controllers: [FlashSaleCampaignController, FlashSaleQueueController, FlashSaleOrderController],
    providers: [
        FlashSaleCampaignRepository,
        FlashSaleCampaignService,
        FlashSaleQueueService,
        FlashSaleOrderService,
        FlashSaleInventorySyncService,
        FlashSaleReconcileService,
        ...(isWorkerOff('flash-sale') ? [] : [FlashSaleProcessor]),
        FlashSaleGateway,
        FlashSaleLuaLoader,
        FlashSaleMetrics,
        FlashSaleMetricsScheduler,
    ],
    exports: [FlashSaleCampaignService, FlashSaleQueueService, FlashSaleInventorySyncService],
})
export class FlashSaleModule {}
