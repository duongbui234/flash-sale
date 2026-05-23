import { ArrayMaxSize, IsArray, IsOptional, IsString } from 'class-validator';

export class PreviewDiscountDto {
    @IsArray()
    @ArrayMaxSize(20)
    @IsString({ each: true })
    @IsOptional()
    couponCodes?: string[];
}
