import { Controller, Post, Body, Req, UseGuards, Delete, Param } from '@nestjs/common';
import type { Request } from 'express';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { FILE_TYPE } from 'src/core/storage/minio.constants';
import { MinioService } from 'src/core/storage/minio.service';
import { CreatePresignedUrlDto } from './dto/create-presigned-url.dto';
import { ConfirmUploadDto } from './dto/confirm-upload.dto';
import { ReviewMediaUploadDto } from './dto/review-media-upload.dto';

@Controller('upload')
export class UploadController {
    constructor(private readonly minioService: MinioService) {}

    @Post('presigned')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('upload:create')
    async getPresignedUrl(@Body() dto: CreatePresignedUrlDto, @Req() req: Request) {
        return this.minioService.generatePresignedPutUrl({
            ...dto,
            userId: req.user!.id,
        });
    }

    @Post('confirm')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('upload:create')
    async confirmUpload(@Body() dto: ConfirmUploadDto, @Req() req: Request) {
        return this.minioService.confirmUpload({
            ...dto,
            userId: req.user!.id,
        });
    }

    @Delete(':id')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('upload:create')
    async deleteFile(@Param('id') id: string, @Req() req: Request) {
        return this.minioService.deleteFileReference(id, req.user!.id);
    }

    /**
     * Phase 5.5 Slice 5 — review image presigned URL.
     *
     * KHÁC `/upload/presigned`: force `type = REVIEW_IMAGE`, requires `review:create`
     * permission (USER role, không phải SELLER như upload:create). Validation
     * (MIME whitelist + maxSize 5MB) đi qua MinioService.validate() vì
     * REVIEW_IMAGE đã được khai báo trong FILE_RULES.
     *
     * Bucket policy: dùng chung bucket `flashsale` với các module khác (single
     * bucket + date-prefix). URL form trả về: http://host:port/flashsale/YYYY/MM/DD/<uuid>.ext
     */
    @Post('review-image')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('review:create')
    async getReviewImagePresignedUrl(@Body() dto: ReviewMediaUploadDto, @Req() req: Request) {
        // Patch D — POST policy thay PUT để MinIO enforce content-length-range
        // + Content-Type ngay tại upload time (đóng cost-attack: client khai 1KB
        // nhưng upload 10GB).
        return this.minioService.generatePresignedPostPolicy({
            type: FILE_TYPE.REVIEW_IMAGE,
            originalName: dto.originalName,
            mimeType: dto.mimeType,
            size: dto.size,
            checksum: dto.checksum,
            userId: req.user!.id,
        });
    }

    /**
     * Phase 5.5 Slice 5 — review video presigned URL (cap 50MB, MP4/MOV).
     */
    @Post('review-video')
    @UseGuards(JwtAuthGuard, PoliciesGuard)
    @RequirePermissions('review:create')
    async getReviewVideoPresignedUrl(@Body() dto: ReviewMediaUploadDto, @Req() req: Request) {
        // Patch D — POST policy (xem comment ở review-image).
        return this.minioService.generatePresignedPostPolicy({
            type: FILE_TYPE.REVIEW_VIDEO,
            originalName: dto.originalName,
            mimeType: dto.mimeType,
            size: dto.size,
            checksum: dto.checksum,
            userId: req.user!.id,
        });
    }
}
