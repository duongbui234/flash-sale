import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SanitizePlain, SanitizeRich } from 'src/common/sanitize/sanitize.decorators';

export class ApplySellerDto {
    @ApiProperty({ example: 'Flash Sale Shop' })
    @SanitizePlain()
    @IsNotEmpty()
    @IsString()
    @MaxLength(255)
    shopName!: string;

    @ApiPropertyOptional()
    @SanitizeRich()
    @IsOptional()
    @IsString()
    description?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    taxCode?: string;
}

export class RejectSellerDto {
    @ApiProperty({ example: 'Tên shop vi phạm tiêu chuẩn cộng đồng' })
    @SanitizePlain()
    @IsNotEmpty()
    @IsString()
    reason!: string;
}
