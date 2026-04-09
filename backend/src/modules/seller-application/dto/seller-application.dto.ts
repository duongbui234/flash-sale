import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ApplySellerDto {
    @ApiProperty({ example: 'Flash Sale Shop' })
    @IsNotEmpty()
    @IsString()
    @MaxLength(255)
    shopName!: string;

    @ApiPropertyOptional()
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
    @IsNotEmpty()
    @IsString()
    reason!: string;
}
