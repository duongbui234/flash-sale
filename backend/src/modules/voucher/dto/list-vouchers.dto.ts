import { IsEnum, IsOptional, IsString, IsUUID, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { CouponKind } from 'src/generated/prisma/client';

export class ListVouchersDto {
    @IsEnum(CouponKind)
    @IsOptional()
    kind?: CouponKind;

    @IsUUID()
    @IsOptional()
    shopId?: string;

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
