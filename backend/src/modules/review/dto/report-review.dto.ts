import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, Length } from 'class-validator';

export enum ReviewReportReason {
    SPAM = 'SPAM',
    OFFENSIVE = 'OFFENSIVE',
    OFFTOPIC = 'OFFTOPIC',
    FAKE = 'FAKE',
    OTHER = 'OTHER',
}

export class ReportReviewDto {
    @ApiProperty({ enum: ReviewReportReason })
    @IsEnum(ReviewReportReason)
    reason!: ReviewReportReason;

    @ApiProperty({ required: false, maxLength: 500 })
    @IsOptional()
    @IsString()
    @Length(0, 500)
    detail?: string;
}
