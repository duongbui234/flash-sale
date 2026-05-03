import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { RefundRequestStatus } from 'src/generated/prisma/client';

export class RefundRequestFilterDto {
    @ApiPropertyOptional({ enum: RefundRequestStatus })
    @IsOptional()
    @IsEnum(RefundRequestStatus)
    @Transform(({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.toUpperCase() : value))
    status?: RefundRequestStatus;

    @ApiPropertyOptional({ description: 'Cursor pagination — RefundRequest.id từ item cuối page trước' })
    @IsOptional()
    @IsString()
    cursor?: string;

    @ApiPropertyOptional({ default: 20, maximum: 50 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(50)
    limit?: number = 20;
}
