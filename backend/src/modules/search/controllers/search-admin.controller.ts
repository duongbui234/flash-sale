import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { ProductIndexMigrator, ReindexResult } from '../infrastructure/product-index.migrator';
import { ReindexBodyDto } from '../dto/reindex.dto';
import { SearchBackfillService, BackfillResult } from '../services/search-backfill.service';
import { SearchDlqService } from '../services/search-dlq.service';

/**
 * Phase 11 Slice 2/3 — Admin trigger reindex + DLQ ops.
 *
 *   POST /admin/search/reindex     — zero-downtime reindex; optional fullBackfill
 *   POST /admin/search/dlq/replay  — drain search DLQ → republish exchange
 *   GET  /admin/search/dlq/size    — current DLQ depth
 *
 * Permission: `search:admin` (ADMIN role gets it implicitly via __ALL__).
 * JwtAuthGuard is registered globally as APP_GUARD; only PoliciesGuard needed here.
 */
@ApiTags('Admin · Search')
@ApiBearerAuth()
@Controller('admin/search')
@UseGuards(PoliciesGuard)
export class SearchAdminController {
    constructor(
        private readonly migrator: ProductIndexMigrator,
        private readonly backfill: SearchBackfillService,
        private readonly dlq: SearchDlqService,
    ) {}

    @Post('reindex')
    @RequirePermissions('search:admin')
    @ApiOperation({ summary: 'Zero-downtime reindex products → new physical index + alias swap' })
    async reindex(@Body() body: ReindexBodyDto): Promise<ReindexResult & { backfill?: BackfillResult }> {
        const result = await this.migrator.reindex(body.targetVersion);
        if (body.fullBackfill) {
            const stats = await this.backfill.backfillAll();
            return { ...result, backfill: stats };
        }
        return result;
    }

    @Post('dlq/replay')
    @RequirePermissions('search:admin')
    @ApiOperation({ summary: 'Replay messages từ search DLQ về exchange chính' })
    async replayDlq(): Promise<{ replayed: number; failed: number }> {
        return this.dlq.replayDlq();
    }

    @Get('dlq/size')
    @RequirePermissions('search:admin')
    @ApiOperation({ summary: 'Lấy số message hiện trên search DLQ' })
    async dlqSize(): Promise<{ size: number }> {
        return { size: await this.dlq.dlqSize() };
    }
}
