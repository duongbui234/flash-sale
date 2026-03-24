import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as Minio from 'minio';
import { FILE_RULES, FILE_TYPE, FileType, PRESIGNED_URL_EXPIRY } from './minio.constants';
import { PrismaService } from '../prisma/prisma.service';
import { randomUUID } from 'node:crypto';
import { FileStatus } from 'src/generated/prisma/enums';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class MinioService {
    private readonly minioClient: Minio.Client;
    private readonly bucket: string;
    private readonly protocol: string;
    private readonly endpoint: string;
    private readonly port: number;

    constructor(
        private readonly prisma: PrismaService,
        private readonly configService: ConfigService
    ) {
        this.bucket = configService.getOrThrow<string>('MINIO_BUCKET');
        this.protocol = configService.getOrThrow<boolean>('MINIO_USE_SSL') ? 'https' : 'http';
        this.endpoint = configService.getOrThrow<string>('MINIO_ENDPOINT');
        this.port = configService.getOrThrow<number>('MINIO_PORT');
        this.minioClient = new Minio.Client({
            endPoint: this.endpoint,
            port: this.port,
            useSSL: configService.getOrThrow<boolean>('MINIO_USE_SSL'),
            accessKey: configService.getOrThrow<string>('MINIO_ACCESS_KEY'),
            secretKey: configService.getOrThrow<string>('MINIO_SECRET_KEY'),
        });
    }

    // ========== 1. VALIDATE ==========
    private validate(type: FileType, mimeType: string, size: number) {
        const rules = FILE_RULES[type];
        if (!rules) throw new BadRequestException('Loại file không hợp lệ');
        if (!rules.allowedMimes.includes(mimeType)) {
            throw new BadRequestException(`Định dạng ${mimeType} không được phép`);
        }
        if (size > rules.maxSize) {
            throw new BadRequestException(`File vượt quá ${rules.maxSize / 1024 / 1024}MB`);
        }
    }
    // ========== 2. GENERATE FOLDER PATH ==========
    private generateFolder(): string {
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        const d = String(now.getDate()).padStart(2, '0');
        return `${y}/${m}/${d}`;
    }
    // ========== 3. GENERATE PRESIGNED URL ==========
    async generatePresignedPutUrl(params: {
        type: FileType;
        originalName: string;
        mimeType: string;
        size: number;
        checksum: string;
        userId: string;
    }) {
        // Step 1: Validate
        this.validate(params.type, params.mimeType, params.size);
        // Step 2: Check checksum — Dedup
        const existingFile = await this.prisma.fileObject.findUnique({
            where: { checksum: params.checksum },
        });
        if (existingFile && existingFile.status === FileStatus.COMPLETED) {
            // File đã tồn tại → Tăng refCount + tạo reference → KHÔNG upload lại
            await this.prisma.$transaction([
                this.prisma.fileObject.update({
                    where: { id: existingFile.id },
                    data: { refCount: { increment: 1 } },
                }),
                this.prisma.fileReference.create({
                    data: {
                        fileId: existingFile.id,
                        entityType: params.type,
                        entityId: '', // Sẽ cập nhật sau khi gắn vào Product
                        uploadedBy: params.userId,
                    },
                }),
            ]);
            return {
                isDuplicate: true,
                fileObjectId: existingFile.id,
                url: this.getFileUrl(existingFile.objectKey),
            };
        }
        // Step 3: File mới → Tạo objectKey + Presigned URL
        const folder = this.generateFolder();
        const ext = params.originalName.split('.').pop() || 'bin';
        const objectKey = `${folder}/${randomUUID()}.${ext}`;
        // Tạo FileObject (PENDING)
        const fileObject = await this.prisma.fileObject.create({
            data: {
                checksum: params.checksum,
                bucket: this.bucket,
                folder,
                objectKey,
                originalName: params.originalName,
                mimeType: params.mimeType,
                size: params.size,
                status: FileStatus.PENDING,
            },
        });
        // Sinh Presigned URL
        const presignedUrl = await this.minioClient.presignedPutObject(this.bucket, objectKey, PRESIGNED_URL_EXPIRY);
        return {
            isDuplicate: false,
            fileObjectId: fileObject.id,
            presignedUrl,
            objectKey,
        };
    }
    // ========== 4. CONFIRM UPLOAD ==========
    async confirmUpload(params: { fileObjectId: string; entityType: FileType; entityId: string; userId: string }) {
        const fileObject = await this.prisma.fileObject.findUnique({
            where: { id: params.fileObjectId },
        });
        if (!fileObject) throw new NotFoundException('File không tồn tại');
        if (fileObject.status === FileStatus.COMPLETED && fileObject.refCount > 0) {
            throw new BadRequestException('File đã được xác nhận');
        }

        // Verify file thực sự đã upload lên MinIO
        try {
            const stat = await this.minioClient.statObject(this.bucket, fileObject.objectKey);
            
            if (stat.size !== fileObject.size) {
                await this.minioClient.removeObject(this.bucket, fileObject.objectKey);
                await this.prisma.fileObject.delete({ where: { id: fileObject.id } });
                throw new BadRequestException(
                    `Kích thước file không khớp: khai báo ${fileObject.size} bytes, thực tế ${stat.size} bytes`
                );
            }
        } catch (error) {
            // Nếu error KHÔNG phải BadRequestException (đã throw ở trên) → file chưa tồn tại trên MinIO
            if (error instanceof BadRequestException) throw error;
            
            await this.prisma.fileObject.delete({ where: { id: fileObject.id } });
            throw new BadRequestException('File chưa được upload lên storage');
        }
        

        // Transaction: update status + refCount + tạo reference
        const [updated] = await this.prisma.$transaction([
            this.prisma.fileObject.update({
                where: { id: fileObject.id },
                data: { status: FileStatus.COMPLETED, refCount: { increment: 1 } },
            }),
            this.prisma.fileReference.create({
                data: {
                    fileId: fileObject.id,
                    entityType: params.entityType,
                    entityId: params.entityId,
                    uploadedBy: params.userId,
                },
            }),
        ]);
        return {
            fileObjectId: updated.id,
            url: this.getFileUrl(updated.objectKey),
        };
    }
    // ========== 5. DELETE FILE REFERENCE ==========
    async deleteFileReference(referenceId: string, userId: string) {
        const ref = await this.prisma.fileReference.findUnique({
            where: { id: referenceId },
        });
        if (!ref || ref.deleted === 1) {
            throw new NotFoundException('File reference không tồn tại');
        }
        await this.prisma.$transaction([
            this.prisma.fileReference.update({
                where: { id: referenceId },
                data: { deleted: 1, deletedBy: userId, deletedAt: new Date() },
            }),
            this.prisma.fileObject.update({
                where: { id: ref.fileId },
                data: { refCount: { decrement: 1 } },
            }),
        ]);
        return { message: 'Xóa file thành công' };
    }
    // ========== 6. GET FILE URL ==========
    getFileUrl(objectKey: string): string {
        return `${this.protocol}://${this.endpoint}:${this.port}/${this.bucket}/${objectKey}`;
    }
}

//