import { Global, Module } from '@nestjs/common';
import { AuthzService } from './authz.service';
import { PoliciesGuard } from './guards/policies.guard';
import { OwnershipGuard } from './guards/ownership.guard';
import { ProductOwnershipStrategy } from './strategies/ownership/product-ownership.strategy';
import { ShopOwnershipStrategy } from './strategies/ownership/shop-ownership.strategy';

@Global()
@Module({
    providers: [AuthzService, PoliciesGuard, OwnershipGuard, ProductOwnershipStrategy, ShopOwnershipStrategy],
    exports: [AuthzService, PoliciesGuard, OwnershipGuard, ProductOwnershipStrategy, ShopOwnershipStrategy],
})
export class AuthzModule {}
