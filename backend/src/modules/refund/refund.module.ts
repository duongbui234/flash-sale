import { Module } from '@nestjs/common';
import { PaymentModule } from '@modules/payment/payment.module';
import { OutboxModule } from '@modules/outbox/outbox.module';
import { RefundService } from './refund.service';
import { RefundController } from './refund.controller';
import { RefundAdminController } from './refund-admin.controller';

@Module({
    imports: [PaymentModule, OutboxModule],
    controllers: [RefundController, RefundAdminController],
    providers: [RefundService],
    exports: [RefundService],
})
export class RefundModule {}
