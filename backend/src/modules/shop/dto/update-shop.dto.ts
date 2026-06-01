import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { SanitizePlain, SanitizeRich } from 'src/common/sanitize/sanitize.decorators';

export class UpdateShopDto {
    @ApiPropertyOptional({ example: 'Flash Sale Official' })
    @SanitizePlain()
    @IsOptional()
    @IsString()
    @MaxLength(255)
    name?: string;

    @ApiPropertyOptional({ example: 'Cửa hàng chính hãng, uy tín từ 2020' })
    @SanitizeRich()
    @IsOptional()
    @IsString()
    @MaxLength(1000)
    description?: string;
}
