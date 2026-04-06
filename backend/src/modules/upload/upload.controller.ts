import { Controller, Post, Body, Req, UseGuards, Delete, Param } from '@nestjs/common';
import type { Request } from 'express';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { MinioService } from 'src/core/storage/minio.service';
import { CreatePresignedUrlDto } from './dto/create-presigned-url.dto';
import { ConfirmUploadDto } from './dto/confirm-upload.dto';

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
}
