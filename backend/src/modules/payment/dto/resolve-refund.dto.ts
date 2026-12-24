import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export const RESOLVE_REFUND_RESULTS = ['SUCCESS', 'FAILED'] as const;
export type ResolveRefundResult = (typeof RESOLVE_REFUND_RESULTS)[number];

/** Thân `PATCH /admin/payments/:id/refund-transactions/:txnId/resolve` (spec SP4b §5.3). */
export class ResolveRefundDto {
    @ApiProperty({ enum: RESOLVE_REFUND_RESULTS, description: 'Kết quả admin đã xác minh trên trang merchant' })
    @IsIn(RESOLVE_REFUND_RESULTS)
    result!: ResolveRefundResult;

    @ApiProperty({ minLength: 1, maxLength: 500 })
    @IsString()
    @MinLength(1)
    @MaxLength(500)
    note!: string;
}
