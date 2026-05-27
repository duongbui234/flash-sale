import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '@common/decorators/public.decorator';
import { TokenBucket } from '../../../throttler/token-bucket.decorator';
import { SearchService } from '../services/search.service';
import { SearchSuggestService } from '../services/search-suggest.service';
import { SearchPopularService } from '../services/search-popular.service';
import { SearchQueryDto } from '../dto/search-query.dto';
import { SearchSuggestDto } from '../dto/search-suggest.dto';
import { SearchResultDto, SearchSuggestDtoResponse } from '../dto/search-result.dto';

// Endpoint là @Public() nên JwtAuthGuard skip — req.user thường undefined.
// Khai báo type này để forward-compat: nếu sau này có "opportunistic JWT"
// middleware populate req.user cho cả Public endpoint, code không cần đổi.
type SearchRequest = Request & {
    user?: { id?: string };
    sessionId?: string;
};

/**
 * Phase 11 Slice 4 — public search endpoints (no auth — homepage / discovery).
 *
 *   GET /search          — main search (ranked, filtered, faceted)
 *   GET /search/suggest  — hybrid autocomplete (products + query strings)
 *   GET /search/popular  — top queries 7d (rỗng cho tới khi Slice 7 ra search_log)
 *
 * Global API prefix `api/v1` được áp dụng từ main.ts.
 * `@Public()` để opt-out khỏi JwtAuthGuard (registered global ở app.module).
 *
 * Phase 13 — Rate limit via Token Bucket (Lua atomic, Redis-backed).
 * Per-route tier config in `backend/src/throttler/throttler.config.ts`.
 *   - search:  60/min anon, 120/min auth
 *   - suggest: 300/min (autocomplete fires often)
 *   - popular: 30/min (heavy cache, low priority)
 */
@ApiTags('Search')
@Controller('search')
@Public()
export class SearchController {
    constructor(
        private readonly search: SearchService,
        private readonly suggest: SearchSuggestService,
        private readonly popular: SearchPopularService,
    ) {}

    @Get()
    @TokenBucket({ name: 'search' })
    @ApiOperation({ summary: 'Main product search (ranked + filtered + faceted)' })
    async doSearch(@Query() dto: SearchQueryDto, @Req() req: SearchRequest): Promise<SearchResultDto> {
        return this.search.search(dto, {
            userId: req.user?.id,
            sessionId: req.sessionId,
        });
    }

    @Get('suggest')
    @TokenBucket({ name: 'suggest' })
    @ApiOperation({ summary: 'Hybrid autocomplete: product hits + query suggestions' })
    async doSuggest(@Query() dto: SearchSuggestDto): Promise<SearchSuggestDtoResponse> {
        return this.suggest.suggest(dto.q);
    }

    @Get('popular')
    @TokenBucket({ name: 'popular' })
    @ApiOperation({ summary: 'Top 20 popular search queries (7d window)' })
    async getPopular(): Promise<{ items: Array<{ query: string; searchCount: number }> }> {
        return { items: await this.popular.getPopular() };
    }
}
