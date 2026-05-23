import { IsString, MaxLength, MinLength } from 'class-validator';

export class ClaimVoucherDto {
    @IsString()
    @MinLength(3)
    @MaxLength(64)
    code!: string;
}
