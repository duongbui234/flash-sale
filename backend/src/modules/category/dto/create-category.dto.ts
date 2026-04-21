import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateCategoryDto {
    @ApiProperty({ example: 'iPhone' })
    @IsString()
    @MinLength(1)
    @MaxLength(255)
    name!: string;

    @ApiProperty({ example: 'iphone', description: 'Chỉ cho phép lowercase a-z, 0-9 và dấu -' })
    @IsString()
    @MinLength(1)
    @MaxLength(255)
    @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'Slug chỉ gồm a-z, 0-9, dấu -' })
    slug!: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    parentId?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    iconUrl?: string;

    @ApiPropertyOptional({ default: 0 })
    @IsOptional()
    @IsInt()
    position?: number;

    @ApiPropertyOptional({ default: true })
    @IsOptional()
    @IsBoolean()
    isActive?: boolean;
}
