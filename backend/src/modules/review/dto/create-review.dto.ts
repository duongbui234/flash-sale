import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, IsUrl, IsUUID, Length, Max, Min } from 'class-validator';
import { SanitizeRich } from 'src/common/sanitize/sanitize.decorators';

export class CreateReviewDto {
    @ApiProperty({ example: '0192f8b0-3a8e-7c4a-8b1f-d2b3a4c5d6e7' })
    @IsUUID()
    orderItemId!: string;

    @ApiProperty({ minimum: 1, maximum: 5, example: 5 })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(5)
    rating!: number;

    @ApiProperty({ required: false, maxLength: 2000 })
    @SanitizeRich()
    @IsOptional()
    @IsString()
    @Length(0, 2000)
    comment?: string;

    @ApiProperty({ type: [String], required: false, default: [] })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(9)
    @IsUrl({ require_tld: false, require_protocol: true }, { each: true })
    images?: string[];

    @ApiProperty({ required: false })
    @IsOptional()
    @IsUrl({ require_tld: false, require_protocol: true })
    videoUrl?: string;
}
