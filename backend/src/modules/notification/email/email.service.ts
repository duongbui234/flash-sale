import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';

export const EMAIL_QUEUE_NAME = 'notifications.email';

export interface EmailJobData {
    notificationId: string | null;
    eventId: string | null;
    userId: string | null;
    to: string;
    subject: string;
    html: string;
    text?: string;
    logId: string;
}

@Injectable()
export class EmailService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(EmailService.name);
    private queue!: Queue<EmailJobData>;

    constructor(private readonly config: ConfigService) {}

    onModuleInit() {
        this.queue = new Queue<EmailJobData>(EMAIL_QUEUE_NAME, {
            connection: {
                host: this.config.getOrThrow('REDIS_HOST'),
                port: this.config.getOrThrow<number>('REDIS_PORT'),
                password: this.config.get('REDIS_PASSWORD') || undefined,
            },
            defaultJobOptions: {
                attempts: 5,
                backoff: { type: 'exponential', delay: 5_000 },
                removeOnComplete: 1000,
                removeOnFail: 5000,
            },
        });
    }

    async onModuleDestroy() {
        await this.queue?.close();
    }

    async enqueue(jobId: string, data: EmailJobData): Promise<void> {
        await this.queue.add('send', data, { jobId });
    }
}
