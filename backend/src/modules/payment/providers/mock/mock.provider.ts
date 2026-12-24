import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { PaymentProvider as PaymentProviderEnum, Prisma } from 'src/generated/prisma/client';

import {
    IPaymentProvider,
    CreatePaymentRequest,
    CreatePaymentResult,
    WebhookVerificationResult,
    RefundRequest,
    RefundResult,
    PaymentStatusResult,
} from '../payment-provider.interface';
import { MockSigner } from './mock.signer';
import { MockConfig } from './mock.config';
import { MOCK_CONFIRM_QUEUE } from './mock.constants';
import type { MockConfirmJobData } from './mock.types';

@Injectable()
export class MockProvider implements IPaymentProvider {
    readonly name = PaymentProviderEnum.MOCK;
    /** Hoàn giả không gọi mạng. */
    readonly refundTimeoutMs = 0;
    private readonly logger = new Logger(MockProvider.name);
    private readonly signer: MockSigner;

    constructor(
        private readonly config: MockConfig,
        @InjectQueue(MOCK_CONFIRM_QUEUE) private readonly confirmQueue: Queue<MockConfirmJobData>,
    ) {
        this.signer = new MockSigner(config.hashSecret);
    }

    async createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult> {
        const providerTxnId = `MOCK-${randomUUID().slice(0, 8).toUpperCase()}`;

        // Schedule auto-confirm via BullMQ delayed job
        await this.confirmQueue.add(
            'mock-confirm',
            {
                paymentId: request.paymentId,
                amount: request.amount.toString(),
                providerTxnId,
            },
            {
                delay: this.config.delayMs,
                jobId: request.paymentId, // Idempotent
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
                removeOnComplete: { count: 100, age: 24 * 3600 },
                removeOnFail: false,
            },
        );

        this.logger.log(`Mock payment scheduled: paymentId=${request.paymentId} delay=${this.config.delayMs}ms`);

        return {
            paymentUrl: `${this.config.frontendUrl}/payment/mock-pending?paymentId=${request.paymentId}`,
            providerTxnId,
            expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        };
    }

    verifyWebhook(payload: Record<string, string>): WebhookVerificationResult {
        const isValid = this.signer.verify(payload);
        const responseCode = payload['mock_ResponseCode'] || '';
        const txnStatus = payload['mock_TransactionStatus'] || '';

        return {
            isValid,
            paymentId: payload['mock_TxnRef'] || '',
            providerTxnId: payload['mock_TransactionNo'] || '',
            amount: new Prisma.Decimal(payload['mock_Amount'] || '0'),
            isSuccess: responseCode === '00' && txnStatus === '00',
            responseCode,
            rawData: { ...payload },
        };
    }

    refund(request: RefundRequest): Promise<RefundResult> {
        // Mock luôn success như trước (MOCK_PAYMENT_FAIL_RATE chỉ áp cho xác nhận thanh toán, không áp cho hoàn).
        this.logger.log(`Mock refund: paymentId=${request.paymentId} amount=${request.amount.toString()}`);
        return Promise.resolve({
            outcome: 'SUCCEEDED',
            success: true,
            providerRefundId: `MOCK-RFND-${randomUUID().slice(0, 8).toUpperCase()}`,
            rawResponse: {
                simulated: true,
                refundedAt: new Date().toISOString(),
                amount: request.amount.toString(),
            },
        });
    }

    getPaymentStatus(providerTxnId: string): Promise<PaymentStatusResult> {
        return Promise.resolve({ status: 'PENDING', rawResponse: { simulated: true, providerTxnId } });
    }
}
