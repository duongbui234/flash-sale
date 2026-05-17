import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, IsUrl, Max, MaxLength, Min } from 'class-validator';

/**
 * Phase 5.7 — body cho POST /products/:productId/images.
 *
 * Flow đang dùng: FE gọi `/upload/presigned` (Phase 5.5 Slice 5 host+bucket
 * validator chỉ check URL khớp MinIO bucket — KHÔNG ràng buộc kiểu file ở
 * client), upload xong gửi URL về đây. Phase 5.7.5 sẽ thêm multipart upload
 * trực tiếp + tự sinh URL.
 */
export class CreateProductImageDto {
    @ApiProperty({ description: 'URL ảnh (MinIO presigned upload trước đó)' })
    @IsString()
    @IsUrl({ require_tld: false }) // require_tld:false vì dev dùng localhost MinIO không có TLD
    url!: string;

    @ApiPropertyOptional({ description: 'Alt text cho accessibility' })
    @IsOptional()
    @IsString()
    @MaxLength(255)
    alt?: string;

    @ApiPropertyOptional({ description: 'Vị trí hiển thị, mặc định 0', minimum: 0, maximum: 1000 })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(1000)
    position?: number;

    @ApiPropertyOptional({ description: 'Đánh dấu là ảnh chính của product' })
    @IsOptional()
    @IsBoolean()
    isMain?: boolean;
}
