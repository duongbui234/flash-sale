import { Global, Module } from '@nestjs/common';
import { MinioService } from './minio.service';
import { PrismaModule } from '../database/prisma.module';

@Global() // Dùng ở nhiều module (Product, Shop, User...)
@Module({
    imports: [PrismaModule],
    providers: [MinioService],
    exports: [MinioService],
})
export class MinioModule {}
