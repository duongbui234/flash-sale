import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { ReviewStatus } from 'src/generated/prisma/client';

/**
 * Admin moderate targets — chỉ PUBLISHED (restore) hoặc HIDDEN (force-hide).
 * KHÔNG cho phép set FLAGGED qua endpoint này: FLAGGED là kết quả tự động của
 * profanity scan / user-report threshold, không phải hành động admin trực tiếp.
 * KHÔNG cho phép REMOVED: đó là soft-delete của owner, dùng DELETE /reviews/:id.
 */
const ADMIN_TARGETS = [ReviewStatus.PUBLISHED, ReviewStatus.HIDDEN] as const;

export class ModerateReviewDto {
    @ApiProperty({ enum: ADMIN_TARGETS, description: 'PUBLISHED to restore, HIDDEN to force-hide' })
    @IsEnum(ADMIN_TARGETS)
    status!: (typeof ADMIN_TARGETS)[number];
}
