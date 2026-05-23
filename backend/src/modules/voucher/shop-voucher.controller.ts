import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { VoucherService } from './voucher.service';

class ShopVoucherQueryDto {
    @IsString()
    @IsOptional()
    cursor?: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(50)
    @IsOptional()
    limit?: number;
}

@Controller('shops')
export class ShopVoucherController {
    constructor(private readonly voucher: VoucherService) {}

    @Get(':shopId/vouchers')
    listForShop(@Param('shopId', ParseUUIDPipe) shopId: string, @Query() q: ShopVoucherQueryDto) {
        return this.voucher.listShopVouchers(shopId, q);
    }
}
