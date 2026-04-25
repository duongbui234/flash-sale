import { Module } from '@nestjs/common';
import { CartModule } from '@modules/cart/cart.module';
import { CheckoutService } from './checkout.service';
import { CheckoutController } from './checkout.controller';

@Module({
    imports: [CartModule], // CartService + CartValidationService inject vào CheckoutService
    controllers: [CheckoutController],
    providers: [CheckoutService],
    exports: [CheckoutService], // Phase 8 PaymentService có thể dùng
})
export class CheckoutModule {}
