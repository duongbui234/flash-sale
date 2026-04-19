import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString } from 'class-validator';
import { PaginationDto } from 'src/shared/dto/pagination.dto';

export class ListShopsAdminDto extends PaginationDto {
    @ApiPropertyOptional({ enum: [1, 0, -1], description: '1=Active, 0=Inactive, -1=Banned' })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @IsIn([1, 0, -1])
    status?: number;

    @ApiPropertyOptional({ description: 'Lọc theo chủ shop' })
    @IsOptional()
    @IsString()
    ownerId?: string;
}
