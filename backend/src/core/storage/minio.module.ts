import { Global, Module } from '@nestjs/common';
import { MinioService } from './minio.service';
import { FileGarbageCollectorService } from './file-garbage-collector.service';
import { PrismaModule } from '../database/prisma.module';

@Global() // Dùng ở nhiều module (Product, Shop, User...)
@Module({
    imports: [PrismaModule],
    providers: [MinioService, FileGarbageCollectorService],
    exports: [MinioService],
})
export class MinioModule {}
