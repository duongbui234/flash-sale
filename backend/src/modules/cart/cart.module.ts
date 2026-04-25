import { Module } from '@nestjs/common';
import { CartService } from './cart.service';
import { CartController } from './cart.controller';
import { CartValidationService } from './cart-validation.service';

@Module({
    controllers: [CartController],
    providers: [CartService, CartValidationService],
    exports: [CartService, CartValidationService], // CheckoutModule cần cả 2
})
export class CartModule {}
