import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CursorPaginationDto {
    @ApiPropertyOptional({ description: 'Con trỏ phân trang (base64url). Bỏ qua để lấy trang đầu.' })
    @IsOptional()
    @IsString({ message: 'Cursor phải là chuỗi' })
    cursor?: string;

    @ApiPropertyOptional({ default: 20, maximum: 100, description: 'Số records muốn lấy' })
    @IsOptional()
    @IsInt({ message: 'Số records phải là số nguyên' })
    @Min(1, { message: 'Số records tối thiểu là 1' })
    @Max(100, { message: 'Số records tối đa là 100' })
    @Type(() => Number)
    limit?: number = 20;
}
