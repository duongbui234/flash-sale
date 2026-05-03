import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsEnum, IsOptional, IsString, IsUrl, Length } from 'class-validator';
import { RefundReasonCode } from 'src/generated/prisma/client';

export class CreateRefundRequestDto {
    @ApiProperty({ enum: RefundReasonCode })
    @IsEnum(RefundReasonCode)
    reasonCode!: RefundReasonCode;

    @ApiProperty({ example: 'Hàng giao sai size, đã liên hệ shop nhưng không phản hồi' })
    @IsString()
    @Length(10, 500)
    reasonText!: string;

    @ApiPropertyOptional({ type: [String], default: [] })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(5)
    @IsUrl({}, { each: true })
    evidenceUrls?: string[];
}
