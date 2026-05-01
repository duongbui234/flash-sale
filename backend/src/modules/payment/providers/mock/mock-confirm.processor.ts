import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { Job } from 'bullmq';

import { MOCK_CONFIRM_QUEUE } from './mock.constants';
import { MockSigner } from './mock.signer';
import { MockConfig } from './mock.config';
import type { MockConfirmJobData, MockIPNPayload } from './mock.types';
import { PaymentService } from '../../payment.service';

@Injectable()
@Processor(MOCK_CONFIRM_QUEUE)
export class MockConfirmJobProcessor extends WorkerHost {
    private readonly logger = new Logger(MockConfirmJobProcessor.name);

    // Tỷ lệ realistic của VNPay sandbox observations
    private readonly FAIL_CODES: Array<[string, number]> = [
        ['51', 0.4], // Insufficient balance
        ['24', 0.3], // User cancelled
        ['11', 0.2], // Expired
        ['07', 0.1], // Fraud suspicion
    ];

    private readonly signer: MockSigner;

    constructor(
        @Inject(forwardRef(() => PaymentService))
        private readonly paymentService: PaymentService,
        private readonly config: MockConfig,
    ) {
        super();
        this.signer = new MockSigner(config.hashSecret);
    }

    async process(job: Job<MockConfirmJobData>): Promise<void> {
        const { paymentId, amount, providerTxnId } = job.data;

        // Determine outcome
        const random = Math.random();
        const shouldFail = random < this.config.failRate;
        const responseCode = shouldFail ? this.pickRandomFailCode() : '00';

        // Build mock IPN payload
        const basePayload: Record<string, string> = {
            mock_TxnRef: paymentId,
            mock_TransactionNo: providerTxnId,
            mock_Amount: amount,
            mock_ResponseCode: responseCode,
            mock_TransactionStatus: shouldFail ? '02' : '00',
            mock_PayDate: this.formatDate(new Date()),
        };

        const signature = this.signer.sign(basePayload);
        const fullPayload: MockIPNPayload = {
            ...basePayload,
            mock_SecureHash: signature,
        } as MockIPNPayload;

        this.logger.log(
            `Mock confirm: paymentId=${paymentId} outcome=${shouldFail ? 'FAIL/' + responseCode : 'SUCCESS'}`,
        );

        // Direct call PaymentService.handleWebhook — bypass HTTP
        try {
            await this.paymentService.handleWebhook('MOCK', fullPayload);
        } catch (error) {
            const err = error as Error;
            this.logger.error(`Mock confirm failed paymentId=${paymentId}: ${err.message}`);
            throw error; // BullMQ retry
        }
    }

    private pickRandomFailCode(): string {
        const r = Math.random();
        let acc = 0;
        for (const [code, prob] of this.FAIL_CODES) {
            acc += prob;
            if (r <= acc) return code;
        }
        return '99';
    }

    private formatDate(date: Date): string {
        const pad = (n: number) => n.toString().padStart(2, '0');
        return (
            date.getUTCFullYear().toString() +
            pad(date.getUTCMonth() + 1) +
            pad(date.getUTCDate()) +
            pad(date.getUTCHours()) +
            pad(date.getUTCMinutes()) +
            pad(date.getUTCSeconds())
        );
    }
}
