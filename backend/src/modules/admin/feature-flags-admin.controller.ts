import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    Patch,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { PERMISSIONS } from '@flash-sale/shared-types';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { FeatureFlagsService } from '../../core/feature-flags/feature-flags.service';
import { CreateFeatureFlagDto, UpdateFeatureFlagDto } from './dto/feature-flag.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('Admin — Feature Flags')
@ApiBearerAuth()
@Controller('admin/feature-flags')
@UseGuards(JwtAuthGuard, PoliciesGuard)
export class FeatureFlagsAdminController {
    constructor(private readonly featureFlags: FeatureFlagsService) {}

    @Get()
    @RequirePermissions(PERMISSIONS.FEATURE_FLAG.MANAGE)
    @ApiOperation({ summary: 'List all feature flags' })
    async list() {
        const flags = await this.featureFlags.list();
        return { data: flags, total: flags.length };
    }

    @Get(':name')
    @RequirePermissions(PERMISSIONS.FEATURE_FLAG.MANAGE)
    @ApiOperation({ summary: 'Get single feature flag by name' })
    async get(@Param('name') name: string) {
        const flag = await this.featureFlags.get(name);
        return { data: flag };
    }

    @Post()
    @RequirePermissions(PERMISSIONS.FEATURE_FLAG.MANAGE)
    @ApiOperation({ summary: 'Create feature flag' })
    @HttpCode(HttpStatus.CREATED)
    async create(@Req() req: Request, @Body() dto: CreateFeatureFlagDto) {
        const userId = (req.user as AuthenticatedUser).id;
        const flag = await this.featureFlags.create({
            ...dto,
            createdById: userId,
        });
        return { data: flag };
    }

    @Patch(':name')
    @RequirePermissions(PERMISSIONS.FEATURE_FLAG.MANAGE)
    @ApiOperation({ summary: 'Update feature flag (optimistic lock via expectedVersion)' })
    async update(@Req() req: Request, @Param('name') name: string, @Body() dto: UpdateFeatureFlagDto) {
        const userId = (req.user as AuthenticatedUser).id;
        const { expectedVersion, ...patch } = dto;
        const flag = await this.featureFlags.update(name, expectedVersion, patch, userId);
        return { data: flag };
    }

    @Delete(':name')
    @RequirePermissions(PERMISSIONS.FEATURE_FLAG.MANAGE)
    @ApiOperation({ summary: 'Delete feature flag' })
    @HttpCode(HttpStatus.NO_CONTENT)
    async delete(@Req() req: Request, @Param('name') name: string) {
        const userId = (req.user as AuthenticatedUser).id;
        await this.featureFlags.delete(name, userId);
    }
}
