import { Body, Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { ProductViewService } from '../product-view.service';

@ApiTags('admin-product-view')
@Controller({ path: 'admin/product-view', version: '1' })
@UseGuards(PoliciesGuard)
export class ProductViewAdminController {
    constructor(private readonly svc: ProductViewService) {}

    @Post(':id/rebuild')
    @ApiBearerAuth()
    @RequirePermissions('product-view:rebuild')
    async rebuildOne(@Param('id', new ParseUUIDPipe({ version: undefined })) id: string) {
        await this.svc.rebuild(id);
        return { ok: true, productId: id };
    }

    @Post('_rebuild-all')
    @ApiBearerAuth()
    @RequirePermissions('product-view:rebuild')
    async rebuildAll(@Body() body: { batchSize?: number }) {
        return this.svc.rebuildAll(body?.batchSize ?? 200);
    }
}
