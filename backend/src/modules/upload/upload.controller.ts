import { Controller, Post, Body, Req, UseGuards, Delete, Param } from '@nestjs/common';
import type { Request } from 'express';
import { Role } from 'src/common/constants/role.constant';
import { Roles } from 'src/common/decorators/roles.decorator';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RoleGuard } from 'src/common/guards/roles.guard';
import { MinioService } from 'src/common/minio/minio.service';
import { CreatePresignedUrlDto } from './dto/create-presigned-url.dto';
import { ConfirmUploadDto } from './dto/confirm-upload.dto';

@Controller('upload')
export class UploadController {
    constructor(private readonly minioService: MinioService) {}

    @Post('presigned')
    @UseGuards(JwtAuthGuard, RoleGuard)
    @Roles(Role.ADMIN, Role.SELLER)
    async getPresignedUrl(@Body() dto: CreatePresignedUrlDto, @Req() req: Request) {
        return this.minioService.generatePresignedPutUrl({
            ...dto,
            userId: req.user!.id,
        });
    }

    @Post('confirm')
    @UseGuards(JwtAuthGuard, RoleGuard)
    @Roles(Role.ADMIN, Role.SELLER)
    async confirmUpload(@Body() dto: ConfirmUploadDto, @Req() req: Request) {
        return this.minioService.confirmUpload({
            ...dto,
            userId: req.user!.id,
        });
    }

    @Delete(':id')
    @UseGuards(JwtAuthGuard, RoleGuard)
    @Roles(Role.ADMIN, Role.SELLER)
    async deleteFile(@Param('id') id: string, @Req() req: Request) {
        return this.minioService.deleteFileReference(id, req.user!.id);
    }
}
