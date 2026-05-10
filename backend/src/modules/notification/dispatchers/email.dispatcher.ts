import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { NotificationType } from 'src/generated/prisma/client';
import { EmailService } from '../email/email.service';
import { EmailDeliveryLogService } from '../email/email-delivery-log.service';
import { NotificationTemplateService } from '../services/notification-template.service';

export interface EmailDispatchContext {
    eventId: string;
    notificationId: string | null;
    userId: string;
    type: NotificationType;
    templateName: string;
    templateData: Record<string, unknown>;
}

@Injectable()
export class EmailDispatcher {
    private readonly logger = new Logger(EmailDispatcher.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly emailService: EmailService,
        private readonly templates: NotificationTemplateService,
        private readonly deliveryLog: EmailDeliveryLogService,
    ) {}

    async send(ctx: EmailDispatchContext): Promise<void> {
        const user = await this.prisma.user.findUnique({
            where: { id: ctx.userId },
            select: { email: true },
        });
        if (!user?.email) {
            this.logger.warn(`Skip email — user ${ctx.userId} has no email`);
            return;
        }

        const { subject, html } = this.templates.renderEmail(ctx.templateName, ctx.templateData);

        const logId = await this.deliveryLog.createQueued({
            notificationId: ctx.notificationId ?? undefined,
            toEmail: user.email,
            subject,
        });

        const jobId = `${ctx.eventId}:${ctx.userId}:EMAIL`;
        await this.emailService.enqueue(jobId, {
            notificationId: ctx.notificationId,
            eventId: ctx.eventId,
            userId: ctx.userId,
            to: user.email,
            subject,
            html,
            logId,
        });
    }
}
