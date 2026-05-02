import { IsUUID, IsIn, IsUrl, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreatePaymentDto {
    @ApiProperty({ description: 'Group ID từ checkout (Phase 6)', format: 'uuid' })
    @IsUUID('all')
    groupId!: string;

    @ApiProperty({ enum: ['VNPAY', 'MOCK', 'MOMO'] })
    @IsIn(['VNPAY', 'MOCK', 'MOMO'])
    provider!: 'VNPAY' | 'MOCK' | 'MOMO';

    @ApiProperty({ description: 'URL FE redirect sau thanh toán' })
    @IsUrl({ require_tld: false })
    returnUrl!: string;

    @ApiProperty({ enum: ['vn', 'en'], required: false })
    @IsOptional()
    @IsIn(['vn', 'en'])
    locale?: 'vn' | 'en';
}

export class CreatePaymentResponseDto {
    @ApiProperty({ format: 'uuid' })
    paymentId!: string;

    @ApiProperty()
    paymentUrl!: string;

    @ApiProperty({ type: 'string', description: 'Decimal as string' })
    amount!: string;

    @ApiProperty()
    currencyCode!: string;

    @ApiProperty({ enum: ['VNPAY', 'MOCK', 'MOMO'] })
    provider!: string;

    @ApiProperty({ format: 'date-time' })
    expiredAt!: string;
}
