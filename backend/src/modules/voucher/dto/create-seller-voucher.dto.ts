import {
    IsDateString,
    IsEnum,
    IsInt,
    IsNumberString,
    IsOptional,
    IsString,
    Matches,
    Max,
    MaxLength,
    Min,
    MinLength,
} from 'class-validator';
import { DiscountType } from 'src/generated/prisma/client';
import { SanitizePlain } from 'src/common/sanitize/sanitize.decorators';

export class CreateSellerVoucherDto {
    @SanitizePlain() @IsString() @MaxLength(120) @IsOptional() campaignName?: string;
    @SanitizePlain() @IsString() @MinLength(3) @MaxLength(64) code!: string;
    @IsEnum(DiscountType) type!: DiscountType;
    @IsNumberString() discountValue!: string;
    @IsNumberString()
    @Matches(/^\d+$/, { message: '$property must be an integer number string' })
    @IsOptional()
    minOrderValue?: string;
    @IsNumberString()
    @Matches(/^\d+$/, { message: '$property must be an integer number string' })
    @IsOptional()
    maxDiscount?: string;
    @IsInt() @Min(0) @Max(1_000_000) usageLimit!: number;
    @IsInt() @Min(0) @Max(100) perUserLimit!: number;
    @IsDateString() startDate!: string;
    @IsDateString() endDate!: string;
}
