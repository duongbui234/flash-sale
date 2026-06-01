import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsDate, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { SanitizePlain } from 'src/common/sanitize/sanitize.decorators';

// ============================================================================
// CreateCampaignDto — tạo Flash Sale campaign mới (status DRAFT).
//
// Validation chính:
//   - slug regex kebab-case
//   - startTime / endTime parse ISO 8601, range check ở service layer
//   - queueIntervalMs ≥ 1000ms (đồng bộ CHECK constraint DB)
// ============================================================================

export class CreateCampaignDto {
    @ApiProperty({ example: 'Flash Sale 12.12', description: 'Tên hiển thị campaign' })
    @SanitizePlain()
    @IsString()
    @MinLength(3)
    @MaxLength(255)
    name!: string;

    @ApiProperty({ example: 'flash-sale-12-12', description: 'URL slug, kebab-case unique' })
    @SanitizePlain()
    @IsString()
    @MinLength(3)
    @MaxLength(255)
    @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
        message: 'slug phải kebab-case (chỉ chữ thường, số, dấu gạch nối)',
    })
    slug!: string;

    @ApiProperty({ example: '2026-12-12T00:00:00+07:00', description: 'ISO 8601 với timezone' })
    @Type(() => Date)
    @IsDate({ message: 'startTime phải là ISO 8601 hợp lệ' })
    startTime!: Date;

    @ApiProperty({ example: '2026-12-12T01:00:00+07:00' })
    @Type(() => Date)
    @IsDate({ message: 'endTime phải là ISO 8601 hợp lệ' })
    endTime!: Date;

    @ApiPropertyOptional({ example: 1, description: 'Số lượng tối đa 1 user mua được mỗi SKU' })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(100)
    maxUserPerSku?: number;

    @ApiPropertyOptional({ example: 50, description: 'Số user pop ra mỗi batch xử lý queue' })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(1000)
    queueBatchSize?: number;

    @ApiPropertyOptional({ example: 5000, description: 'Khoảng cách giữa các batch (ms, ≥ 1000)' })
    @IsOptional()
    @IsInt()
    @Min(1000)
    @Max(60000)
    queueIntervalMs?: number;
}

export class UpdateCampaignDto {
    @ApiPropertyOptional()
    @SanitizePlain()
    @IsOptional()
    @IsString()
    @MinLength(3)
    @MaxLength(255)
    name?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    startTime?: Date;

    @ApiPropertyOptional()
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    endTime?: Date;

    @ApiPropertyOptional()
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(100)
    maxUserPerSku?: number;

    @ApiPropertyOptional()
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(1000)
    queueBatchSize?: number;

    @ApiPropertyOptional()
    @IsOptional()
    @IsInt()
    @Min(1000)
    @Max(60000)
    queueIntervalMs?: number;
}

// ── Query DTO ─────────────────────────────────────────────────────────

export class ListCampaignsQueryDto {
    @ApiPropertyOptional({
        example: 'ACTIVE,SCHEDULED',
        description: 'Comma-separated FlashSaleCampaignStatus',
    })
    @IsOptional()
    @IsString()
    @Transform(({ value }) => (typeof value === 'string' ? value : undefined))
    status?: string;

    @ApiPropertyOptional({ example: 20 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit?: number;
}
