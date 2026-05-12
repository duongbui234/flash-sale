import { IsInt, IsNotEmpty, IsString, Min } from 'class-validator';

/**
 * Phase 5.5 Slice 5 — Review media upload request.
 *
 * Khác CreatePresignedUrlDto: KHÔNG có `type` field — controller tự force
 * REVIEW_IMAGE/REVIEW_VIDEO theo route. Client không được tự chọn type để
 * tránh smuggling sai bucket/quota.
 *
 * Vẫn yêu cầu `size + checksum` để (1) tận dụng dedup MinioService và
 * (2) reject file vượt limit trước khi sinh presigned URL.
 */
export class ReviewMediaUploadDto {
    @IsString()
    @IsNotEmpty()
    originalName!: string;

    @IsString()
    @IsNotEmpty()
    mimeType!: string;

    @IsInt()
    @Min(1)
    size!: number;

    @IsString()
    @IsNotEmpty()
    checksum!: string;
}
