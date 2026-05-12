import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

/**
 * Phase 5.5 Slice 7 — DTO cho seller reply một review.
 *
 * Reply là single-shot (one-shot in DB column `sellerReply` / `sellerReplyAt`):
 * service throw 409 nếu đã có reply trước đó. Edit/delete reply chưa support v1.
 */
export class SellerReplyDto {
    @ApiProperty({ maxLength: 1000, description: 'Nội dung phản hồi của seller' })
    @IsString()
    @Length(1, 1000)
    reply!: string;
}
