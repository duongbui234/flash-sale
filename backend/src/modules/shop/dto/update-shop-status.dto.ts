import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt } from 'class-validator';

// Seller chỉ chuyển giữa Active (1) và Inactive (0). Banned (-1) chỉ ADMIN qua endpoint /ban.
export class UpdateShopStatusDto {
    @ApiProperty({ enum: [0, 1], description: '1 = Active, 0 = Inactive' })
    @IsInt()
    @IsIn([0, 1], { message: 'Seller chỉ được chuyển giữa Active (1) và Inactive (0)' })
    status!: number;
}
