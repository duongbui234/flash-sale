import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsPositive, IsUUID } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { CursorPaginationDto } from 'src/shared/dto/cursor-pagination.dto';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';

export enum ProductListSort {
    RECENT = 'recent',
    POPULAR = 'popular',
    PRICE_ASC = 'price_asc',
    PRICE_DESC = 'price_desc',
}

export class ListProductsDto extends CursorPaginationDto {
    // Lọc product thuộc category này hoặc bất kỳ descendant nào (closure table).
    @ApiPropertyOptional({ description: 'Filter products thuộc category này hoặc descendants' })
    @IsOptional()
    @Transform(({ value }: { value: unknown }) => (value === '' ? undefined : (value as string)))
    @IsUUID('all', { message: 'categoryId phải là UUID hợp lệ' })
    categoryId?: string;

    @ApiPropertyOptional({ description: 'Filter theo shop' })
    @IsOptional()
    @Transform(({ value }: { value: unknown }) => (value === '' ? undefined : (value as string)))
    @IsUUID('all', { message: 'shopId phải là UUID hợp lệ' })
    shopId?: string;

    @ApiPropertyOptional({ description: 'Chỉ lấy product đang trong flash sale' })
    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    isFlashSale?: boolean;

    @ApiPropertyOptional({ description: 'Giá tối thiểu' })
    @IsOptional()
    @Type(() => Number)
    @IsPositive()
    minPrice?: number;

    @ApiPropertyOptional({ description: 'Giá tối đa' })
    @IsOptional()
    @Type(() => Number)
    @IsPositive()
    maxPrice?: number;

    @ApiPropertyOptional({ enum: ProductListSort, default: ProductListSort.RECENT })
    @IsOptional()
    @IsEnum(ProductListSort)
    sort?: ProductListSort = ProductListSort.RECENT;
}
