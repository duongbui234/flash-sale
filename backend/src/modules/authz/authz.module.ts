import { Global, Module } from '@nestjs/common';
import { AuthzService } from './authz.service';
import { PoliciesGuard } from './guards/policies.guard';

@Global()
@Module({
    providers: [AuthzService, PoliciesGuard],
    exports: [AuthzService, PoliciesGuard],
})
export class AuthzModule {}
