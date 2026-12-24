import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import { RABBITMQ_EXCHANGES, RABBITMQ_QUEUES } from './topology';
import { ProcessedEventService } from './consumers/processed-event.service';
import { StockReservationConsumer } from './consumers/stock-reservation.consumer';
import { FlashSaleModule } from '../flash-sale/flash-sale.module';
import { isWorkerOff } from 'src/common/workers-off';

// ============================================================================
// MessagingModule — hạ tầng AMQP toàn project.
//
// @Global() vì AmqpConnection cần inject vào nhiều module (OutboxPublisher,
// các consumer Phase 7+). Không phải import MessagingModule ở mọi nơi.
//
// enableControllerDiscovery: true — Golevelup tự scan @RabbitSubscribe decorators
// trên các provider trong toàn app, đăng ký consumer tự động lúc bootstrap.
//
// NEST_WORKERS_OFF=stock-reservation ⇒ consumer bị loại khỏi providers, không subscribe queue.
// ============================================================================

@Global()
@Module({
    imports: [
        // StockReservationConsumer cần FlashSaleInventorySyncService để trả suất đơn flash sale bị hủy.
        FlashSaleModule,
        RabbitMQModule.forRootAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                uri: config.getOrThrow<string>('RABBITMQ_URI'),
                exchanges: RABBITMQ_EXCHANGES,
                // queues: declarative queue + binding (cho DLQ). Consumer queue khai báo qua
                // @RabbitSubscribe — KHÔNG add vào đây để tránh duplicate assert.
                queues: RABBITMQ_QUEUES,
                connectionInitOptions: {
                    // wait: false → app boot ngay, không chờ broker ready.
                    // amqp-connection-manager reconnect background mỗi 5s (heartbeatIntervalInSeconds default).
                    // Lý do: outbox pattern là ASYNC — write event vào DB không cần AMQP live.
                    // Khi broker on, publisher tự pickup row PENDING + publish.
                    // Pattern này resilient hơn fail-fast: k8s rolling restart broker không crash app.
                    wait: false,
                },
                channels: {
                    default: {
                        // Prefetch count — số message tối đa Golevelup hold trong memory
                        // trước khi ack. 10 là balance giữa throughput và memory pressure
                        // khi có 10k message backlog.
                        prefetchCount: 10,
                        default: true,
                    },
                },
                // Bật để Golevelup auto-discover @RabbitSubscribe decorators ở mọi module.
                enableControllerDiscovery: true,
            }),
        }),
    ],
    providers: [ProcessedEventService, ...(isWorkerOff('stock-reservation') ? [] : [StockReservationConsumer])],
    exports: [RabbitMQModule, ProcessedEventService],
})
export class MessagingModule {}
