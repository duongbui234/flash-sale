import { IsBoolean, IsDateString, IsInt, IsOptional, Max, Min } from 'class-validator';

export class UpdateVoucherDto {
    @IsDateString() @IsOptional() endDate?: string;
    @IsInt() @Min(0) @Max(1_000_000) @IsOptional() usageLimit?: number;
    @IsBoolean() @IsOptional() isActive?: boolean;
}
