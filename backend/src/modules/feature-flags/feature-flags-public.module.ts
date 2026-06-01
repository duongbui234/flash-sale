import { Module } from '@nestjs/common';
import { JwtConfigModule } from '../../core/jwt/jwt-config.module';
import { FeatureFlagsPublicController } from './feature-flags.controller';

@Module({
    imports: [JwtConfigModule],
    controllers: [FeatureFlagsPublicController],
})
export class FeatureFlagsPublicModule {}
