import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class BanShopDto {
    @ApiProperty({ example: 'Vi phạm chính sách: bán hàng giả' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(500)
    reason!: string;
}
