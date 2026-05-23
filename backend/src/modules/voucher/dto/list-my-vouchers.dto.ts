import { IsEnum, IsOptional, IsString, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';

export class ListMyVouchersDto {
    @IsEnum(['usable', 'used', 'expired'])
    @IsOptional()
    status?: 'usable' | 'used' | 'expired';

    @IsString()
    @IsOptional()
    cursor?: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(50)
    @IsOptional()
    limit?: number;
}
