import { Module } from '@nestjs/common';
import { ProductImageController } from './product-image.controller';
import { ProductImageService } from './product-image.service';

/**
 * Phase 5.7 — Product image management module.
 *
 * KHÔNG @Global: chỉ exports `ProductImageService` cho seeder/tooling
 * (Phase 5.7.5 seed sẽ inject service này khi backfill).
 * AuthzModule (@Global) cung cấp PoliciesGuard, PrismaModule (@Global) cung
 * cấp PrismaService → không cần import gì thêm.
 */
@Module({
    controllers: [ProductImageController],
    providers: [ProductImageService],
    exports: [ProductImageService],
})
export class ProductImageModule {}
