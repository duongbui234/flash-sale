import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateShopDto {
    @ApiPropertyOptional({ example: 'Flash Sale Official' })
    @IsOptional()
    @IsString()
    @MaxLength(255)
    name?: string;

    @ApiPropertyOptional({ example: 'Cửa hàng chính hãng, uy tín từ 2020' })
    @IsOptional()
    @IsString()
    @MaxLength(1000)
    description?: string;
}
