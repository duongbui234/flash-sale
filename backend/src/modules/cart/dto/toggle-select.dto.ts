import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsInt, Min } from 'class-validator';

export class ToggleSelectDto {
    @ApiProperty({
        example: true,
        description: 'Trạng thái checkbox trong giỏ hàng',
    })
    @IsBoolean({ message: 'isSelected phải là boolean' })
    isSelected!: boolean;

    @ApiProperty({
        example: 0,
        description: 'Version hiện tại của CartItem (optimistic lock)',
        minimum: 0,
    })
    @IsInt()
    @Min(0)
    expectedVersion!: number;
}
