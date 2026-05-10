import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- @sendgrid/mail là CJS module, chỉ work với require dưới nodenext
import sgMail = require('@sendgrid/mail');
import { EmailTransport, SendMailInput } from './email-transport.interface';

@Injectable()
export class SendGridTransport implements EmailTransport, OnModuleInit {
    private readonly logger = new Logger(SendGridTransport.name);

    constructor(private readonly config: ConfigService) {}

    onModuleInit() {
        const apiKey = this.config.get<string>('SENDGRID_API_KEY');
        if (!apiKey) {
            // Note: chỉ throw khi factory thực sự chọn 'sendgrid'.
            // Provider được đăng ký global, OnModuleInit sẽ chạy khi inject.
            // Để tránh fail dev mode khi EMAIL_TRANSPORT=mailpit, log warning thay vì throw.
            this.logger.warn('SENDGRID_API_KEY not set — SendGridTransport sẽ fail nếu được dùng');
            return;
        }
        sgMail.setApiKey(apiKey);
    }

    async send(mail: SendMailInput): Promise<{ providerId: string }> {
        const apiKey = this.config.get<string>('SENDGRID_API_KEY');
        if (!apiKey) {
            throw new Error('SENDGRID_API_KEY required khi EMAIL_TRANSPORT=sendgrid');
        }
        const [response] = await sgMail.send({
            to: mail.to,
            from: mail.from,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
            headers: mail.headers,
        });
        const headers = response.headers as Record<string, string | string[] | undefined>;
        const headerValue = headers['x-message-id'];
        const messageId = (Array.isArray(headerValue) ? headerValue[0] : headerValue) ?? `sg-${Date.now()}`;
        this.logger.debug(`sendgrid sent messageId=${messageId} status=${response.statusCode}`);
        return { providerId: messageId };
    }
}
