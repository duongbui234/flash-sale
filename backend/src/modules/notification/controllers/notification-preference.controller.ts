import { Body, Controller, Get, HttpCode, Patch, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { NotificationPreferenceService } from '../services/notification-preference.service';
import { UpdatePreferencesDto } from '../dto/notification-preference.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PoliciesGuard)
@Controller('me/notification-preferences')
export class NotificationPreferenceController {
    constructor(private readonly svc: NotificationPreferenceService) {}

    @Get()
    @RequirePermissions('notification_preference:manage')
    async list(@Req() req: Request) {
        const items = await this.svc.listResolved((req.user as AuthenticatedUser).id);
        return { items };
    }

    @Patch()
    @HttpCode(200)
    @RequirePermissions('notification_preference:manage')
    async update(@Req() req: Request, @Body() dto: UpdatePreferencesDto) {
        const userId = (req.user as AuthenticatedUser).id;
        await this.svc.upsertMany(userId, dto.items);
        const items = await this.svc.listResolved(userId);
        return { items };
    }
}
