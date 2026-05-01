import { IsString, MinLength, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RefundPaymentDto {
    @ApiProperty({ minLength: 10, maxLength: 500 })
    @IsString()
    @MinLength(10, { message: 'Lý do tối thiểu 10 ký tự' })
    @MaxLength(500)
    reason!: string;

    // Phase 8 KHÔNG có amount — full refund only
    // Phase 12 sẽ thêm @IsOptional() amount với @IsDecimalString
}

export class RefundResponseDto {
    @ApiProperty()
    success!: boolean;

    @ApiProperty({ format: 'uuid' })
    refundTransactionId!: string;

    @ApiProperty({ nullable: true })
    providerRefundId!: string | null;

    @ApiProperty({ type: 'string' })
    amount!: string;

    @ApiProperty({ format: 'date-time' })
    refundedAt!: string;
}
