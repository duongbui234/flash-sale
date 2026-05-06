import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

// ============================================================================
// PlaceFlashSaleOrderDto — body của POST /flash-sale/campaigns/:id/purchase.
//
// idempotencyKey KHÔNG nằm trong DTO — đã extract từ header `Idempotency-Key`
// bởi IdempotencyInterceptor (Stripe-spec).
// ============================================================================

export class PlaceFlashSaleOrderDto {
    @ApiProperty({ example: '01926d34-7e8b-7c2a-bf4c-2f0a8c9f1234', description: 'ProductSku.id' })
    @IsUUID('all')
    skuId!: string;

    @ApiProperty({ example: 1, description: 'Số lượng mua, ≤ maxUserPerSku' })
    @IsInt()
    @Min(1)
    @Max(100)
    quantity!: number;
}
