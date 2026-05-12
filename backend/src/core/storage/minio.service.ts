import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as Minio from 'minio';
import { FILE_RULES, FileType, PRESIGNED_URL_EXPIRY } from './minio.constants';
import { PrismaService } from '../database/prisma.service';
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
        private readonly configService: ConfigService,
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
        this.validate(params.type, params.mimeType, params.size);
        const result = await this.findOrCreateFileObject(params);

        if (result.state === 'duplicate') {
            return {
                isDuplicate: true as const,
                fileObjectId: result.fileObject.id,
                url: this.getFileUrl(result.fileObject.objectKey),
            };
        }

        const presignedUrl = await this.minioClient.presignedPutObject(
            this.bucket,
            result.fileObject.objectKey,
            PRESIGNED_URL_EXPIRY,
        );
        return {
            isDuplicate: false as const,
            fileObjectId: result.fileObject.id,
            presignedUrl,
            objectKey: result.fileObject.objectKey,
        };
    }

    /**
     * Phase 5.5 hardening — POST policy version of `generatePresignedPutUrl`.
     *
     * Trả về POST URL + form fields. Client phải POST với FormData, KHÔNG dùng PUT.
     * Khác PUT presigned: MinIO enforce content-length-range + Content-Type tại
     * upload time → reject ngay tại MinIO nếu vượt limit / sai MIME. Đóng cost-
     * attack vector (client declare size 1KB nhưng upload 10GB).
     *
     * Tradeoff: client phải build FormData thay vì PUT raw body.
     */
    async generatePresignedPostPolicy(params: {
        type: FileType;
        originalName: string;
        mimeType: string;
        size: number;
        checksum: string;
        userId: string;
    }) {
        this.validate(params.type, params.mimeType, params.size);
        const result = await this.findOrCreateFileObject(params);

        if (result.state === 'duplicate') {
            return {
                isDuplicate: true as const,
                fileObjectId: result.fileObject.id,
                url: this.getFileUrl(result.fileObject.objectKey),
            };
        }

        const rules = FILE_RULES[params.type];
        const policy = this.minioClient.newPostPolicy();
        policy.setBucket(this.bucket);
        policy.setKey(result.fileObject.objectKey);
        policy.setExpires(new Date(Date.now() + PRESIGNED_URL_EXPIRY * 1000));
        // Min 1 byte để chặn 0-byte upload. Max = limit thật cho FILE_TYPE.
        policy.setContentLengthRange(1, rules.maxSize);
        // MinIO sẽ verify Content-Type header chính xác (không phải startsWith).
        policy.setContentType(params.mimeType);

        const { postURL, formData } = await this.minioClient.presignedPostPolicy(policy);
        return {
            isDuplicate: false as const,
            fileObjectId: result.fileObject.id,
            postURL,
            formData,
            objectKey: result.fileObject.objectKey,
        };
    }

    /**
     * Idempotent file-object resolution với race-safe retry pattern.
     * 4 trạng thái lookup:
     *   - COMPLETED → return state='duplicate', caller dùng URL trực tiếp (KHÔNG cần upload lại).
     *     Caller PHẢI gọi confirmUpload(fileObjectId, entityId) để tạo FileReference + bump refCount.
     *   - PENDING → reuse row, caller sinh presigned URL mới (URL cũ có thể expire).
     *   - FAILED  → delete row + recreate (row cũ là phế phẩm).
     *   - không có → create mới. Catch P2002 race → re-loop.
     *
     * Refactor (Patch D): helper KHÔNG còn gọi MinIO bên trong — chỉ resolve FileObject row.
     * Caller (generatePresignedPutUrl / generatePresignedPostPolicy) lo phần MinIO presign.
     */
    private async findOrCreateFileObject(params: {
        type: FileType;
        originalName: string;
        mimeType: string;
        size: number;
        checksum: string;
        userId: string;
    }): Promise<
        | { state: 'duplicate'; fileObject: { id: string; objectKey: string } }
        | { state: 'pending'; fileObject: { id: string; objectKey: string } }
    > {
        const MAX_RETRY = 3;
        for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
            const existing = await this.prisma.fileObject.findUnique({
                where: { checksum: params.checksum },
            });

            if (existing) {
                if (existing.status === FileStatus.COMPLETED) {
                    return {
                        state: 'duplicate',
                        fileObject: { id: existing.id, objectKey: existing.objectKey },
                    };
                }
                if (existing.status === FileStatus.PENDING) {
                    return {
                        state: 'pending',
                        fileObject: { id: existing.id, objectKey: existing.objectKey },
                    };
                }
                // FAILED — xóa row + tạo lại fresh.
                await this.prisma.fileObject.delete({ where: { id: existing.id } }).catch(() => undefined);
            }

            // Create mới
            const folder = this.generateFolder();
            const ext = params.originalName.split('.').pop() || 'bin';
            const objectKey = `${folder}/${randomUUID()}.${ext}`;
            try {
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
                return {
                    state: 'pending',
                    fileObject: { id: fileObject.id, objectKey: fileObject.objectKey },
                };
            } catch (e) {
                // Race: client khác vừa insert cùng checksum trong khe findUnique→create.
                // Catch P2002, loop để hit branch existing.
                if (
                    e &&
                    typeof e === 'object' &&
                    'code' in e &&
                    (e as { code: string }).code === 'P2002' &&
                    attempt < MAX_RETRY
                ) {
                    continue;
                }
                throw e;
            }
        }
        throw new BadRequestException('Không thể tạo presigned URL sau nhiều lần thử');
    }
    // ========== 4. CONFIRM UPLOAD ==========
    async confirmUpload(params: { fileObjectId: string; entityType: FileType; entityId: string; userId: string }) {
        const fileObject = await this.prisma.fileObject.findUnique({
            where: { id: params.fileObjectId },
        });
        if (!fileObject) throw new NotFoundException('File không tồn tại');

        if (fileObject.status === FileStatus.COMPLETED) {
            // Dedup path: file đã có sẵn trên MinIO. Tạo reference mới cho entity này + bump refCount.
            const [, updated] = await this.prisma.$transaction([
                this.prisma.fileReference.create({
                    data: {
                        fileId: fileObject.id,
                        entityType: params.entityType,
                        entityId: params.entityId,
                        uploadedBy: params.userId,
                    },
                }),
                this.prisma.fileObject.update({
                    where: { id: fileObject.id },
                    data: { refCount: { increment: 1 } },
                    select: { id: true, objectKey: true },
                }),
            ]);
            return { fileObjectId: updated.id, url: this.getFileUrl(updated.objectKey) };
        }

        if (fileObject.status === FileStatus.FAILED) {
            throw new BadRequestException('File upload thất bại, vui lòng upload lại');
        }

        // status === PENDING → verify MinIO upload + validate MIME match + size match.
        let stat;
        try {
            stat = await this.minioClient.statObject(this.bucket, fileObject.objectKey);
        } catch {
            // Mark FAILED rồi báo lỗi — GC sẽ cleanup.
            await this.prisma.fileObject
                .update({
                    where: { id: fileObject.id },
                    data: { status: FileStatus.FAILED },
                })
                .catch(() => undefined);
            throw new BadRequestException('File chưa được upload lên storage');
        }

        if (stat.size !== fileObject.size) {
            await this.minioClient.removeObject(this.bucket, fileObject.objectKey).catch(() => undefined);
            await this.prisma.fileObject
                .update({
                    where: { id: fileObject.id },
                    data: { status: FileStatus.FAILED },
                })
                .catch(() => undefined);
            throw new BadRequestException(
                `Kích thước file không khớp: khai báo ${fileObject.size} bytes, thực tế ${stat.size} bytes`,
            );
        }

        // Verify MIME thực tế trên MinIO (header Content-Type set bởi client lúc PUT) match declared.
        const meta = stat.metaData as Record<string, string> | undefined;
        const actualMime = meta?.['content-type'] ?? meta?.['Content-Type'];
        if (actualMime && actualMime !== fileObject.mimeType) {
            await this.minioClient.removeObject(this.bucket, fileObject.objectKey).catch(() => undefined);
            await this.prisma.fileObject
                .update({
                    where: { id: fileObject.id },
                    data: { status: FileStatus.FAILED },
                })
                .catch(() => undefined);
            throw new BadRequestException(
                `Loại file không khớp: khai báo ${fileObject.mimeType}, thực tế ${actualMime}`,
            );
        }

        // Re-validate against FILE_RULES — đảm bảo allowedMimes cho entityType này.
        this.validate(params.entityType, fileObject.mimeType, fileObject.size);

        // TX: PENDING → COMPLETED + tạo reference.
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

        const updated = await this.prisma.$transaction(async (tx) => {
            await tx.fileReference.update({
                where: { id: referenceId },
                data: { deleted: 1, deletedBy: userId, deletedAt: new Date() },
            });
            return tx.fileObject.update({
                where: { id: ref.fileId },
                data: { refCount: { decrement: 1 } },
                select: { id: true, refCount: true, objectKey: true },
            });
        });

        // Nếu không còn reference nào — xóa blob trên MinIO + xóa FileObject row.
        // Để janitor cron dọn nếu MinIO removeObject fail (vd transient network).
        if (updated.refCount <= 0) {
            try {
                await this.minioClient.removeObject(this.bucket, updated.objectKey);
                await this.prisma.fileObject.delete({ where: { id: updated.id } });
            } catch {
                // GC sẽ retry sau. Không throw — UX deletion vẫn thành công.
            }
        }

        return { message: 'Xóa file thành công' };
    }
    // ========== 6. GET FILE URL ==========
    getFileUrl(objectKey: string): string {
        return `${this.protocol}://${this.endpoint}:${this.port}/${this.bucket}/${objectKey}`;
    }

    /** Wrapper public cho `Minio.Client.removeObject` — dùng bởi GC service. */
    async removeMinioObject(objectKey: string): Promise<void> {
        await this.minioClient.removeObject(this.bucket, objectKey);
    }
}

//
