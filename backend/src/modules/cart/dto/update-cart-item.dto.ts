import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';
import { CART_POLICY } from 'src/shared/constants/cart.constant';

export class UpdateCartItemDto {
    @ApiProperty({
        example: 3,
        description: 'Số lượng mới',
        minimum: 1,
        maximum: CART_POLICY.MAX_QUANTITY_PER_ITEM,
    })
    @IsInt({ message: 'quantity phải là số nguyên' })
    @Min(1, { message: 'quantity tối thiểu là 1' })
    @Max(CART_POLICY.MAX_QUANTITY_PER_ITEM, {
        message: `quantity tối đa là ${CART_POLICY.MAX_QUANTITY_PER_ITEM}`,
    })
    quantity!: number;

    @ApiProperty({
        example: 0,
        description: 'Version hiện tại của CartItem (dùng cho optimistic locking). Lấy từ GET /cart.',
        minimum: 0,
    })
    @IsInt({ message: 'expectedVersion phải là số nguyên' })
    @Min(0)
    expectedVersion!: number;
}
