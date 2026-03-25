import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { RedisModule } from './common/redis/redis.module';
import { AuthModule } from './modules/auth/auth.module';
import { PrismaModule } from './common/prisma/prisma.module';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { ProductModule } from './modules/product/product.module';
import { JwtConfigModule } from './common/jwt/jwt-config.module';
import { MinioModule } from './common/minio/minio.module';
import { UploadModule } from './modules/upload/upload.module';
import { ConfigModule } from '@nestjs/config';
import { envValidationSchema } from './config/env.validation';

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            validationSchema: envValidationSchema,
            envFilePath: '.env',
        }),
        RedisModule,
        AuthModule,
        PrismaModule,
        ProductModule,
        JwtConfigModule,
        MinioModule,
        UploadModule,
    ],
    controllers: [],
    providers: [
        {
            provide: APP_INTERCEPTOR,
            useClass: TransformInterceptor,
        },
    ],
})
export class AppModule {}
