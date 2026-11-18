import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';

export enum SearchSortOption {
    RELEVANCE = 'relevance',
    SOLD = 'sold',
    PRICE_ASC = 'price_asc',
    PRICE_DESC = 'price_desc',
    NEWEST = 'newest',
    RATING = 'rating',
}

const SAFE_QUERY_REGEX = /^[\p{L}\p{N}\s\-_.,]+$/u;

export class SearchQueryDto {
    @IsString()
    @MaxLength(100)
    @Matches(SAFE_QUERY_REGEX, { message: 'Query contains unsupported characters' })
    q!: string;

    @IsOptional()
    @IsString()
    @MaxLength(64)
    category?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    minPrice?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    maxPrice?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    rating?: number;

    @IsOptional()
    @IsString()
    @MaxLength(64)
    shopId?: string;

    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    isFlashSale?: boolean;

    @IsOptional()
    @IsEnum(SearchSortOption)
    sort?: SearchSortOption = SearchSortOption.RELEVANCE;

    @IsOptional()
    @IsString()
    @MaxLength(500)
    cursor?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    limit?: number = 24;
}
