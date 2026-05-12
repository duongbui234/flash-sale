import { ApiProperty } from '@nestjs/swagger';
import { ReviewStatus } from 'src/generated/prisma/client';

export class ReviewResponseDto {
    @ApiProperty() id!: string;
    @ApiProperty() productId!: string;
    @ApiProperty() orderItemId!: string;
    @ApiProperty() userId!: string;
    @ApiProperty() shopId!: string;
    @ApiProperty({ minimum: 1, maximum: 5 }) rating!: number;
    @ApiProperty({ required: false, nullable: true }) comment!: string | null;
    @ApiProperty({ type: [String] }) images!: string[];
    @ApiProperty({ required: false, nullable: true }) videoUrl!: string | null;
    @ApiProperty({ enum: ReviewStatus }) status!: ReviewStatus;
    @ApiProperty() isVerified!: boolean;
    @ApiProperty({ required: false, nullable: true }) sellerReply!: string | null;
    @ApiProperty({ required: false, nullable: true }) sellerReplyAt!: string | null;
    @ApiProperty() helpfulCount!: number;
    @ApiProperty({ required: false, nullable: true }) editedAt!: string | null;
    @ApiProperty() editCount!: number;
    @ApiProperty() createdAt!: string;
}

export class ReviewListResponseDto {
    @ApiProperty({ type: [ReviewResponseDto] }) items!: ReviewResponseDto[];
    @ApiProperty({ required: false, nullable: true }) nextCursor!: string | null;
}
