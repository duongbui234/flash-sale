import { IsOptional, IsIn, IsUUID, IsDateString, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class AdminPaymentFilterDto {
    @ApiProperty({ enum: ['PENDING', 'COMPLETED', 'FAILED', 'EXPIRED', 'REFUNDED'], required: false })
    @IsOptional()
    @IsIn(['PENDING', 'COMPLETED', 'FAILED', 'EXPIRED', 'REFUNDED'])
    status?: 'PENDING' | 'COMPLETED' | 'FAILED' | 'EXPIRED' | 'REFUNDED';

    @ApiProperty({ enum: ['VNPAY', 'MOCK'], required: false })
    @IsOptional()
    @IsIn(['VNPAY', 'MOCK'])
    provider?: string;

    @ApiProperty({ format: 'uuid', required: false })
    @IsOptional()
    @IsUUID('all')
    userId?: string;

    @ApiProperty({ format: 'uuid', required: false })
    @IsOptional()
    @IsUUID('all')
    groupId?: string;

    @ApiProperty({ required: false })
    @IsOptional()
    @IsDateString()
    fromDate?: string;

    @ApiProperty({ required: false })
    @IsOptional()
    @IsDateString()
    toDate?: string;

    @ApiProperty({ required: false })
    @IsOptional()
    minAmount?: string;

    @ApiProperty({ required: false })
    @IsOptional()
    maxAmount?: string;

    @ApiProperty({ required: false })
    @IsOptional()
    cursor?: string;

    @ApiProperty({ required: false, default: 20 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit?: number;
}
