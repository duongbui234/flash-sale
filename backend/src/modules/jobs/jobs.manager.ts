import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { RESERVATION_EXPIRY_QUEUE } from './jobs.constants';

/**
 * Phase 13 — central manager for BullMQ queue lifecycle.
 * Used by ShutdownService Phase 1 to pause workers (stop accepting new work)
 * while in-flight jobs finish via DrainTracker.
 */
@Injectable()
export class JobsManager {
    private readonly logger = new Logger(JobsManager.name);

    constructor(@InjectQueue(RESERVATION_EXPIRY_QUEUE) private readonly reservationQueue: Queue) {}

    async pauseAll(): Promise<void> {
        // Phase 1 semantics — stop accepting new jobs. Active jobs continue
        // in flight; they're tracked via DrainTracker 'bullmq-job' so Phase 2
        // awaitDrain('bullmq-job', timeoutMs) blocks until they complete.
        await this.reservationQueue.pause();
        this.logger.warn({ event: 'bullmq_paused', queue: RESERVATION_EXPIRY_QUEUE });
    }
}
