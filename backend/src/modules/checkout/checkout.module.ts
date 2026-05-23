import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import { CartModule } from '@modules/cart/cart.module';
import { OutboxModule } from '@modules/outbox/outbox.module';
import { JobsModule } from '@modules/jobs/jobs.module';
import { VoucherModule } from '@modules/voucher/voucher.module';

import { CheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';

@Module({
    imports: [CartModule, OutboxModule, CqrsModule, JobsModule, VoucherModule], // CartService + CartValidationService + VoucherService inject vào CheckoutService
    controllers: [CheckoutController],
    providers: [CheckoutService],
    exports: [CheckoutService], // Phase 8 PaymentService có thể dùng
})
export class CheckoutModule {}
