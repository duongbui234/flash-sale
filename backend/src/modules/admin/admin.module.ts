import { Module } from '@nestjs/common';
import { AuthzModule } from '@modules/authz/authz.module';
import { FeatureFlagsAdminController } from './feature-flags-admin.controller';

@Module({
    imports: [AuthzModule],
    controllers: [FeatureFlagsAdminController],
})
export class AdminModule {}
