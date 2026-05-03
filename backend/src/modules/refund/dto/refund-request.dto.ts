import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RefundReasonCode, RefundRequestStatus } from 'src/generated/prisma/client';

export class RefundRequestDto {
    @ApiProperty({ format: 'uuid' }) id!: string;
    @ApiProperty({ format: 'uuid' }) orderId!: string;
    @ApiProperty({ format: 'uuid' }) userId!: string;
    @ApiProperty({ enum: RefundReasonCode }) reasonCode!: RefundReasonCode;
    @ApiProperty() reasonText!: string;
    @ApiProperty({ type: [String] }) evidenceUrls!: string[];
    @ApiProperty({ enum: RefundRequestStatus }) status!: RefundRequestStatus;
    @ApiPropertyOptional({ nullable: true }) adminNote!: string | null;
    @ApiPropertyOptional({ nullable: true }) paymentId!: string | null;
    @ApiPropertyOptional({ nullable: true }) refundedAmount!: string | null;
    @ApiPropertyOptional({ nullable: true }) providerRefundId!: string | null;
    @ApiProperty({ format: 'date-time' }) createdAt!: string;
    @ApiPropertyOptional({ nullable: true, format: 'date-time' }) processedAt!: string | null;
}

export class RefundRequestListDto {
    @ApiProperty({ type: [RefundRequestDto] }) items!: RefundRequestDto[];
    @ApiPropertyOptional({ nullable: true }) nextCursor!: string | null;
}
