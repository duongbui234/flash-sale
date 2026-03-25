import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsInt, Min } from 'class-validator';

export class UpdateSkuDto {
    @ApiProperty({ required: false })
    @IsNumber()
    @Min(0)
    @IsOptional()
    price?: number;

    @ApiProperty({ required: false })
    @IsNumber()
    @Min(0)
    @IsOptional()
    originalPrice?: number;

    @ApiProperty({ required: false })
    @IsInt()
    @IsOptional()
    status?: number;
}
