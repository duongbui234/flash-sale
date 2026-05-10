import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { PoliciesGuard } from '@modules/authz/guards/policies.guard';
import { RequirePermissions } from '@modules/authz/decorators/check-policies.decorator';
import { NotificationService } from '../services/notification.service';
import { ListNotificationsQueryDto } from '../dto/notification.dto';

interface AuthenticatedUser {
    id: string;
    role: string;
}

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PoliciesGuard)
@Controller('notifications')
export class NotificationController {
    constructor(private readonly svc: NotificationService) {}

    @Get()
    @RequirePermissions('notification:read')
    list(@Req() req: Request, @Query() q: ListNotificationsQueryDto) {
        return this.svc.list((req.user as AuthenticatedUser).id, q);
    }

    @Get('unread-count')
    @RequirePermissions('notification:read')
    async unreadCount(@Req() req: Request) {
        return { count: await this.svc.unreadCount((req.user as AuthenticatedUser).id) };
    }

    @Patch(':id/read')
    @HttpCode(204)
    @RequirePermissions('notification:update')
    async markRead(@Req() req: Request, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
        await this.svc.markRead((req.user as AuthenticatedUser).id, id);
    }

    @Patch('read-all')
    @RequirePermissions('notification:update')
    markAllRead(@Req() req: Request) {
        return this.svc.markAllRead((req.user as AuthenticatedUser).id);
    }
}
