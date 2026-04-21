import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class MoveCategoryDto {
    @ApiProperty({
        nullable: true,
        description: 'ID parent mới, null để chuyển thành root',
    })
    @IsOptional()
    @IsString()
    newParentId!: string | null;
}
