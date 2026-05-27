import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ReservationExpiryProcessor } from './processors/reservation-expiry.processor';
import { JobsManager } from './jobs.manager';
import { OrderModule } from '@modules/order/order.module';
import { RESERVATION_EXPIRY_QUEUE } from './jobs.constants';

// ============================================================================
// JobsModule — BullMQ delayed jobs cho reservation expiry + future business jobs.
//
// Global vì @InjectQueue cần available ở CheckoutService (enqueue khi tạo Order).
//
// Queue name constant nằm trong jobs.constants.ts để tránh circular import
// giữa module registration, producer và processor.
// ============================================================================

@Module({
    imports: [
        OrderModule,
        // Connection global cho mọi BullMQ queue/worker.
        BullModule.forRootAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                connection: {
                    host: config.getOrThrow<string>('REDIS_HOST'),
                    port: config.getOrThrow<number>('REDIS_PORT'),
                    password: config.get<string>('REDIS_PASSWORD') || undefined,
                    // BullMQ best practice: disable maxRetriesPerRequest cho worker connection.
                    maxRetriesPerRequest: null,
                },
            }),
        }),
        // Register queue cho reservation expiry — caller inject qua @InjectQueue.
        BullModule.registerQueue({
            name: RESERVATION_EXPIRY_QUEUE,
            defaultJobOptions: {
                // Default retry policy cho mọi job push vào queue này.
                attempts: 3,
                backoff: { type: 'exponential', delay: 5_000 },
                // Cleanup completed/failed jobs để không phình Redis.
                removeOnComplete: { count: 100, age: 24 * 3600 }, // keep last 100 hoặc 24h
                removeOnFail: { count: 50, age: 7 * 24 * 3600 }, // keep last 50 hoặc 7 ngày (debug)
            },
        }),
    ],
    providers: [ReservationExpiryProcessor, JobsManager],
    exports: [BullModule, JobsManager], // export để CheckoutService inject @InjectQueue + ShutdownService pause
})
export class JobsModule {}
