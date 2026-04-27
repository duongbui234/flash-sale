import { Module } from '@nestjs/common';
import { OutboxWriterService } from './outbox-writer.service';
import { OutboxPublisherService } from './outbox-publisher.service';
import { OutboxCleanupService } from './outbox-cleanup.service';

// ============================================================================
// OutboxModule — wire 3 service:
// 1. Writer  — helper sync, gọi từ business service trong tx
// 2. Publisher — cron 1s, poll PENDING + publish AMQP
// 3. Cleanup — cron 1h, xoá PUBLISHED > 7 days
//
// Phụ thuộc: PrismaService (DI từ DatabaseModule global) + AmqpConnection
// (DI từ MessagingModule global, đã đăng ký Step 4).
//
// Export Writer để CheckoutService + OrderService import dùng.
// Publisher + Cleanup không cần export — chạy nội bộ qua @Cron.
// ============================================================================

@Module({
    providers: [OutboxWriterService, OutboxPublisherService, OutboxCleanupService],
    exports: [OutboxWriterService],
})
export class OutboxModule {}
