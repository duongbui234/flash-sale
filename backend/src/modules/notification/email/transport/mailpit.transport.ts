import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';
import { EmailTransport, SendMailInput } from './email-transport.interface';

@Injectable()
export class MailpitTransport implements EmailTransport {
    private readonly logger = new Logger(MailpitTransport.name);
    private readonly transporter: Transporter;

    constructor(private readonly config: ConfigService) {
        this.transporter = createTransport({
            host: this.config.getOrThrow<string>('SMTP_HOST'),
            port: this.config.getOrThrow<number>('SMTP_PORT'),
            secure: false,
            auth: this.config.get<string>('SMTP_USER')
                ? { user: this.config.get('SMTP_USER'), pass: this.config.get('SMTP_PASS') }
                : undefined,
        });
    }

    async send(mail: SendMailInput): Promise<{ providerId: string }> {
        const info = (await this.transporter.sendMail({
            from: mail.from,
            to: mail.to,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
            headers: mail.headers,
        })) as { messageId: string };
        this.logger.debug(`mailpit sent messageId=${info.messageId} to=${mail.to}`);
        return { providerId: info.messageId };
    }
}
