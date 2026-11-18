import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';

export enum ReviewSort {
    RECENT = 'recent',
    HELPFUL = 'helpful',
    HIGHEST = 'highest',
    LOWEST = 'lowest',
}

export class ReviewFilterDto {
    @ApiPropertyOptional({ minimum: 1, maximum: 5 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(5)
    rating?: number;

    @ApiPropertyOptional()
    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    hasMedia?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    hasReply?: boolean;

    @ApiPropertyOptional({ enum: ReviewSort, default: ReviewSort.RECENT })
    @IsOptional()
    @IsEnum(ReviewSort)
    sort?: ReviewSort = ReviewSort.RECENT;

    @ApiPropertyOptional()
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
