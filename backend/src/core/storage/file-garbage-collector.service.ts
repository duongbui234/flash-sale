import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../database/prisma.service';
import { RedisService } from '../cache/redis.service';
import { MinioService } from './minio.service';
import { FileStatus } from 'src/generated/prisma/enums';
import { isWorkerOff } from 'src/common/workers-off';

const LOCK_KEY = 'cron:file-garbage-collector';
const LOCK_TTL_SECONDS = 600; // 10 phút

// PENDING files older than 1h — client never PUT to MinIO sau khi sinh presigned URL.
const PENDING_GRACE_MS = 60 * 60 * 1000;
// COMPLETED files với refCount=0 quá 24h — tất cả reference đã xóa, blob mồ côi.
const ORPHAN_BLOB_GRACE_MS = 24 * 60 * 60 * 1000;
// FAILED files — xóa ngay sau 1 ngày.
const FAILED_GRACE_MS = 24 * 60 * 60 * 1000;

const BATCH_LIMIT = 200;

@Injectable()
export class FileGarbageCollectorService {
    private readonly logger = new Logger(FileGarbageCollectorService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly minio: MinioService,
    ) {}

    /**
     * Cron @EVERY_HOUR — dọn 3 loại file mồ côi:
     *   1. PENDING > PENDING_GRACE_MS (1h) — client không PUT lên MinIO
     *   2. FAILED > FAILED_GRACE_MS (24h)
     *   3. COMPLETED + refCount=0 > ORPHAN_BLOB_GRACE_MS (24h)
     *
     * Distributed lock qua Redis SETNX để tránh chạy đồng thời multi-instance.
     */
    @Cron(CronExpression.EVERY_HOUR)
    async sweep(): Promise<void> {
        if (isWorkerOff('file-gc')) return;
        const acquired = await this.redis.getClient().set(LOCK_KEY, '1', 'EX', LOCK_TTL_SECONDS, 'NX');
        if (!acquired) {
            this.logger.debug('Lock occupied, skip tick');
            return;
        }

        try {
            const stats = {
                pendingCleaned: 0,
                failedCleaned: 0,
                orphanBlobsCleaned: 0,
                minioFailures: 0,
            };

            // 1. PENDING quá hạn — client không upload
            const pendingCutoff = new Date(Date.now() - PENDING_GRACE_MS);
            const stalePending = await this.prisma.fileObject.findMany({
                where: { status: FileStatus.PENDING, createdAt: { lt: pendingCutoff } },
                take: BATCH_LIMIT,
                select: { id: true, objectKey: true },
            });
            for (const f of stalePending) {
                const ok = await this.deleteBlobAndRow(f.objectKey, f.id);
                if (ok) stats.pendingCleaned++;
                else stats.minioFailures++;
            }

            // 2. FAILED quá hạn
            const failedCutoff = new Date(Date.now() - FAILED_GRACE_MS);
            const staleFailed = await this.prisma.fileObject.findMany({
                where: { status: FileStatus.FAILED, createdAt: { lt: failedCutoff } },
                take: BATCH_LIMIT,
                select: { id: true, objectKey: true },
            });
            for (const f of staleFailed) {
                const ok = await this.deleteBlobAndRow(f.objectKey, f.id);
                if (ok) stats.failedCleaned++;
                else stats.minioFailures++;
            }

            // 3. COMPLETED + refCount=0 quá hạn
            const orphanCutoff = new Date(Date.now() - ORPHAN_BLOB_GRACE_MS);
            const orphans = await this.prisma.fileObject.findMany({
                where: { status: FileStatus.COMPLETED, refCount: { lte: 0 }, createdAt: { lt: orphanCutoff } },
                take: BATCH_LIMIT,
                select: { id: true, objectKey: true },
            });
            for (const f of orphans) {
                const ok = await this.deleteBlobAndRow(f.objectKey, f.id);
                if (ok) stats.orphanBlobsCleaned++;
                else stats.minioFailures++;
            }

            const total = stats.pendingCleaned + stats.failedCleaned + stats.orphanBlobsCleaned;
            if (total > 0 || stats.minioFailures > 0) {
                this.logger.log(
                    `GC sweep done — pending:${stats.pendingCleaned} failed:${stats.failedCleaned} orphan:${stats.orphanBlobsCleaned} minioFailures:${stats.minioFailures}`,
                );
            } else {
                this.logger.debug('GC sweep: nothing to clean');
            }
        } finally {
            await this.redis.getClient().del(LOCK_KEY);
        }
    }

    /** Xóa blob MinIO trước (best effort) rồi xóa DB row. Trả false nếu MinIO fail — giữ DB row để retry. */
    private async deleteBlobAndRow(objectKey: string, fileObjectId: string): Promise<boolean> {
        try {
            await this.minio.removeMinioObject(objectKey);
        } catch (e) {
            // MinIO có thể trả NoSuchKey nếu file không tồn tại — coi như đã xóa, tiếp tục xóa DB row.
            const isNoSuchKey = e instanceof Error && /NoSuchKey|NotFound/i.test(e.message);
            if (!isNoSuchKey) {
                this.logger.warn(`MinIO removeObject failed for ${objectKey}: ${String(e)}`);
                return false;
            }
        }
        try {
            await this.prisma.fileObject.delete({ where: { id: fileObjectId } });
            return true;
        } catch (e) {
            this.logger.warn(`Prisma delete failed for ${fileObjectId}: ${String(e)}`);
            return false;
        }
    }
}
