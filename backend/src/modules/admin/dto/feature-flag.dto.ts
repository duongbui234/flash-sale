import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

export class CreateFeatureFlagDto {
    @ApiProperty({ example: 'new_search_algorithm' })
    @IsString()
    @Matches(/^[a-z][a-z0-9_]{2,63}$/, {
        message: 'name must be lowercase snake_case, start with letter, 3-64 chars',
    })
    name!: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    description?: string;

    @ApiPropertyOptional({ default: false })
    @IsOptional()
    @IsBoolean()
    enabled?: boolean;

    @ApiPropertyOptional({ minimum: 0, maximum: 100, default: 0 })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(100)
    rolloutPercentage?: number;

    @ApiPropertyOptional({ type: [String] })
    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    allowedUserIds?: string[];

    @ApiPropertyOptional({ type: [String] })
    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    allowedRoles?: string[];

    @ApiPropertyOptional({ default: false })
    @IsOptional()
    @IsBoolean()
    clientVisible?: boolean;

    @ApiPropertyOptional({ default: false })
    @IsOptional()
    @IsBoolean()
    killSwitch?: boolean;
}

export class UpdateFeatureFlagDto {
    @ApiProperty({ description: 'Optimistic lock version from previous GET' })
    @IsInt()
    @Min(1)
    expectedVersion!: number;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    description?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    enabled?: boolean;

    @ApiPropertyOptional({ minimum: 0, maximum: 100 })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(100)
    rolloutPercentage?: number;

    @ApiPropertyOptional({ type: [String] })
    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    allowedUserIds?: string[];

    @ApiPropertyOptional({ type: [String] })
    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    allowedRoles?: string[];

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    clientVisible?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @IsBoolean()
    killSwitch?: boolean;
}
