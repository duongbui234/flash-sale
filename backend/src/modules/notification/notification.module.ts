import { Module } from '@nestjs/common';
import { isWorkerOff } from 'src/common/workers-off';
import { NotificationController } from './controllers/notification.controller';
import { NotificationPreferenceController } from './controllers/notification-preference.controller';
import { NotificationService } from './services/notification.service';
import { NotificationGateway } from './realtime/notification.gateway';
import { NotificationTemplateService } from './services/notification-template.service';
import { NotificationPreferenceService } from './services/notification-preference.service';
import { InAppDispatcher } from './dispatchers/in-app.dispatcher';
import { SocketDispatcher } from './dispatchers/socket.dispatcher';
import { MailpitTransport } from './email/transport/mailpit.transport';
import { SendGridTransport } from './email/transport/sendgrid.transport';
import { emailTransportFactory } from './email/transport/email-transport.factory';
import { EmailDeliveryLogService } from './email/email-delivery-log.service';
import { EmailService } from './email/email.service';
import { EmailWorker } from './email/email.worker';
import { EmailDispatcher } from './dispatchers/email.dispatcher';
import { NotificationDispatchConsumer } from './consumers/notification-dispatch.consumer';

@Module({
    controllers: [NotificationController, NotificationPreferenceController],
    providers: [
        NotificationService,
        NotificationGateway,
        NotificationTemplateService,
        NotificationPreferenceService,
        InAppDispatcher,
        SocketDispatcher,
        MailpitTransport,
        SendGridTransport,
        emailTransportFactory,
        EmailDeliveryLogService,
        EmailService,
        EmailWorker,
        EmailDispatcher,
        ...(isWorkerOff('notification-dispatch') ? [] : [NotificationDispatchConsumer]),
    ],
    exports: [
        NotificationService,
        NotificationGateway,
        NotificationTemplateService,
        NotificationPreferenceService,
        InAppDispatcher,
        SocketDispatcher,
        EmailDispatcher,
    ],
})
export class NotificationModule {}
