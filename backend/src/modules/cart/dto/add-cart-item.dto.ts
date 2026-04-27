import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsUUID, Max, Min } from 'class-validator';
import { CART_POLICY } from 'src/shared/constants/cart.constant';

export class AddCartItemDto {
    @ApiProperty({
        example: '550e8400-e29b-41d4-a716-446655440000',
        description: 'UUID của ProductSku',
    })
    @IsUUID('all', { message: 'skuId phải là UUID hợp lệ' })
    skuId!: string;

    @ApiProperty({
        example: 2,
        description: 'Số lượng muốn thêm',
        minimum: 1,
        maximum: CART_POLICY.MAX_QUANTITY_PER_ITEM,
    })
    @IsInt({ message: 'quantity phải là số nguyên' })
    @Min(1, { message: 'quantity tối thiểu là 1' })
    @Max(CART_POLICY.MAX_QUANTITY_PER_ITEM, {
        message: `quantity tối đa là ${CART_POLICY.MAX_QUANTITY_PER_ITEM}`,
    })
    quantity!: number;
}
