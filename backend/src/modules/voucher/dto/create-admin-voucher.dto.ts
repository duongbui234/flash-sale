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
    IsUUID,
} from 'class-validator';
import { CouponKind, DiscountType } from 'src/generated/prisma/client';
import { SanitizePlain } from 'src/common/sanitize/sanitize.decorators';

export class CreateAdminVoucherDto {
    @SanitizePlain() @IsString() @MaxLength(120) @IsOptional() campaignName?: string;
    @SanitizePlain() @IsString() @MinLength(3) @MaxLength(64) code!: string;
    @IsEnum(CouponKind) kind!: CouponKind;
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
    @IsInt() @Min(0) @Max(10_000_000) usageLimit!: number;
    @IsInt() @Min(0) @Max(100) perUserLimit!: number;
    @IsDateString() startDate!: string;
    @IsDateString() endDate!: string;
    @IsUUID() @IsOptional() campaignId?: string; // optional reuse of existing campaign
}
