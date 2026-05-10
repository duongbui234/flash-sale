import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EMAIL_TRANSPORT, EmailTransport } from './email-transport.interface';
import { MailpitTransport } from './mailpit.transport';
import { SendGridTransport } from './sendgrid.transport';

/**
 * Inject MailpitTransport + SendGridTransport trực tiếp vào factory thay vì dùng ModuleRef.get().
 * Lý do: NestJS đảm bảo các provider trong `inject[]` đã được khởi tạo TRƯỚC khi factory chạy.
 * ModuleRef.get() có thể trả về undefined nếu provider chưa kịp init lúc factory được gọi.
 */
export const emailTransportFactory = {
    provide: EMAIL_TRANSPORT,
    inject: [ConfigService, MailpitTransport, SendGridTransport],
    useFactory: (config: ConfigService, mailpit: MailpitTransport, sendgrid: SendGridTransport): EmailTransport => {
        const transport = config.get<string>('EMAIL_TRANSPORT', 'mailpit');
        const logger = new Logger('EmailTransportFactory');
        switch (transport) {
            case 'mailpit':
                logger.log('Using MailpitTransport');
                return mailpit;
            case 'sendgrid':
                logger.log('Using SendGridTransport');
                return sendgrid;
            default:
                throw new Error(`Unknown EMAIL_TRANSPORT: ${transport}`);
        }
    },
};
