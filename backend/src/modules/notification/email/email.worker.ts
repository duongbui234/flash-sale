import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Worker } from 'bullmq';
import { EMAIL_QUEUE_NAME, EmailJobData } from './email.service';
import { EMAIL_TRANSPORT } from './transport/email-transport.interface';
import type { EmailTransport } from './transport/email-transport.interface';
import { EmailDeliveryLogService } from './email-delivery-log.service';

@Injectable()
export class EmailWorker implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(EmailWorker.name);
    private worker?: Worker<EmailJobData>;

    constructor(
        private readonly config: ConfigService,
        @Inject(EMAIL_TRANSPORT) private readonly transport: EmailTransport,
        private readonly deliveryLog: EmailDeliveryLogService,
    ) {}

    onModuleInit() {
        this.worker = new Worker<EmailJobData>(EMAIL_QUEUE_NAME, (job) => this.process(job), {
            connection: {
                host: this.config.getOrThrow('REDIS_HOST'),
                port: this.config.getOrThrow<number>('REDIS_PORT'),
                password: this.config.get('REDIS_PASSWORD') || undefined,
            },
            concurrency: 8,
        });
        this.worker.on('failed', (job, err) =>
            this.logger.warn(`email job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`),
        );
    }

    async onModuleDestroy() {
        await this.worker?.close();
    }

    async process(job: Job<EmailJobData>): Promise<void> {
        const data = job.data;
        if (data.notificationId && (await this.deliveryLog.existsSent(data.notificationId))) {
            this.logger.debug(`skip already-sent notif ${data.notificationId}`);
            return;
        }
        try {
            const { providerId } = await this.transport.send({
                to: data.to,
                from: this.config.get<string>('MAIL_FROM') ?? 'no-reply@flash-sale.local',
                subject: data.subject,
                html: data.html,
                text: data.text,
            });
            await this.deliveryLog.markSent(data.logId, providerId);
        } catch (err) {
            const msg = (err as Error).message ?? String(err);
            const willRetry = job.attemptsMade + 1 < (job.opts.attempts ?? 5);
            await this.deliveryLog.markFailed(data.logId, msg, willRetry);
            throw err;
        }
    }
}
