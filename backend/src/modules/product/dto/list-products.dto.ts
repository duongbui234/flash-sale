import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { Transform } from 'class-transformer';
import { CursorPaginationDto } from 'src/shared/dto/cursor-pagination.dto';

export class ListProductsDto extends CursorPaginationDto {
    // Lọc product thuộc category này hoặc bất kỳ descendant nào (closure table).
    @ApiPropertyOptional({ description: 'Filter products thuộc category này hoặc descendants' })
    @IsOptional()
    @Transform(({ value }: { value: unknown }) => (value === '' ? undefined : (value as string)))
    @IsUUID('all', { message: 'categoryId phải là UUID hợp lệ' })
    categoryId?: string;
}
