import { Module } from '@nestjs/common';
import { VoucherService } from './voucher.service';
import { VoucherRepository } from './voucher.repository';
import { DiscountCalculator } from './discount-calculator';
import { VoucherController } from './voucher.controller';
import { ShopVoucherController } from './shop-voucher.controller';
import { SellerVoucherController } from './seller-voucher.controller';
import { AdminVoucherController } from './admin-voucher.controller';

@Module({
    providers: [VoucherService, VoucherRepository, DiscountCalculator],
    controllers: [VoucherController, ShopVoucherController, SellerVoucherController, AdminVoucherController],
    exports: [VoucherService, DiscountCalculator],
})
export class VoucherModule {}
