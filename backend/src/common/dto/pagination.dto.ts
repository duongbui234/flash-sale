import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min, Max, IsString } from 'class-validator';

export class PaginationDto {
    @ApiPropertyOptional({ default: 1, minimum: 1, description: 'Trang hiện tại' })
    @IsOptional()
    @IsInt({ message: 'Trang hiện tại phải là số nguyên' })
    @Min(1, { message: 'Trang thấp nhất là 1' })
    @Type(() => Number)
    page?: number = 1;

    @ApiPropertyOptional({ default: 20, maximum: 100, description: 'Số records trên 1 trang' })
    @IsOptional()
    @IsInt({ message: 'Số records trên 1 trang phải là số nguyên' })
    @Max(100, { message: 'Số records trên 1 trang tối đa là 100' })
    @Min(1, { message: 'Số records trên 1 trang tối thiểu là 1' })
    @Type(() => Number)
    limit?: number = 20;
}
