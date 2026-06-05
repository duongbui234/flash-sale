import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { MockConfirmJobProcessor } from './mock-confirm.processor';
import { MockConfig } from './mock.config';
import { PaymentService } from '../../payment.service';
import { MOCK_CONFIRM_QUEUE } from './mock.constants';
import type { Job } from 'bullmq';
import type { MockConfirmJobData } from './mock.types';

function makeJob(data: MockConfirmJobData): Job<MockConfirmJobData> {
    return { data } as Job<MockConfirmJobData>;
}

describe('MockConfirmJobProcessor', () => {
    let processor: MockConfirmJobProcessor;
    let paymentService: DeepMockProxy<PaymentService>;

    const FAKE_CONFIG: Partial<MockConfig> = {
        hashSecret: 'test-secret-1234567890',
        failRate: 0.0,
    };

    beforeEach(async () => {
        paymentService = mockDeep<PaymentService>();

        const module = await Test.createTestingModule({
            providers: [
                MockConfirmJobProcessor,
                { provide: MockConfig, useValue: FAKE_CONFIG },
                { provide: PaymentService, useValue: paymentService },
                { provide: `BullQueue_${MOCK_CONFIRM_QUEUE}`, useValue: {} },
            ],
        }).compile();

        processor = module.get(MockConfirmJobProcessor);
    });

    it('calls paymentService.handleWebhook with MOCK provider and signed payload', async () => {
        paymentService.handleWebhook.mockResolvedValue({ rspCode: '00', message: 'Success' });
        const job = makeJob({ paymentId: 'pay-1', amount: '100000', providerTxnId: 'MOCK-ABCD1234' });

        await processor.process(job);

        expect(paymentService.handleWebhook).toHaveBeenCalledTimes(1);
        const [provider, payload] = paymentService.handleWebhook.mock.calls[0];
        expect(provider).toBe('MOCK');
        expect(payload['mock_TxnRef']).toBe('pay-1');
        expect(payload['mock_SecureHash']).toBeDefined();
    });

    it('sends success payload when failRate=0', async () => {
        paymentService.handleWebhook.mockResolvedValue({ rspCode: '00', message: 'Success' });
        // Force failRate=0 deterministically
        jest.spyOn(Math, 'random').mockReturnValue(0.5);

        const job = makeJob({ paymentId: 'pay-2', amount: '50000', providerTxnId: 'MOCK-TEST0001' });
        await processor.process(job);

        const [, payload] = paymentService.handleWebhook.mock.calls[0];
        expect(payload['mock_ResponseCode']).toBe('00');
        expect(payload['mock_TransactionStatus']).toBe('00');
        jest.spyOn(Math, 'random').mockRestore();
    });

    it('sends failure payload when failRate=1', async () => {
        // Use processor with failRate=1
        const failConfig = { ...FAKE_CONFIG, failRate: 1.0 };
        paymentService.handleWebhook.mockResolvedValue({ rspCode: '00', message: 'Already processed' });

        const module = await Test.createTestingModule({
            providers: [
                MockConfirmJobProcessor,
                { provide: MockConfig, useValue: failConfig },
                { provide: PaymentService, useValue: paymentService },
                { provide: `BullQueue_${MOCK_CONFIRM_QUEUE}`, useValue: {} },
            ],
        }).compile();
        const failProcessor = module.get(MockConfirmJobProcessor);

        const job = makeJob({ paymentId: 'pay-3', amount: '75000', providerTxnId: 'MOCK-FAIL0001' });
        await failProcessor.process(job);

        const [, payload] = paymentService.handleWebhook.mock.calls[0];
        expect(payload['mock_ResponseCode']).not.toBe('00');
        expect(payload['mock_TransactionStatus']).toBe('02');
    });

    it('rethrows when handleWebhook throws (BullMQ retry)', async () => {
        paymentService.handleWebhook.mockRejectedValue(new Error('DB down'));
        const job = makeJob({ paymentId: 'pay-4', amount: '100', providerTxnId: 'MOCK-ERR0001' });

        await expect(processor.process(job)).rejects.toThrow('DB down');
    });

    it('pickRandomFailCode returns one of the configured FAIL_CODES', async () => {
        // Use failRate=1 and spy on Math.random for exact code
        const failConfig = { ...FAKE_CONFIG, failRate: 1.0 };
        paymentService.handleWebhook.mockResolvedValue({ rspCode: '00', message: 'ok' });

        const module = await Test.createTestingModule({
            providers: [
                MockConfirmJobProcessor,
                { provide: MockConfig, useValue: failConfig },
                { provide: PaymentService, useValue: paymentService },
                { provide: `BullQueue_${MOCK_CONFIRM_QUEUE}`, useValue: {} },
            ],
        }).compile();
        const proc = module.get(MockConfirmJobProcessor);

        // math.random returns 0.95 → acc passes all fail codes → returns '99'
        jest.spyOn(Math, 'random')
            .mockReturnValueOnce(0.999) // shouldFail check → 1.0 > 0.999, so fail
            .mockReturnValueOnce(0.999); // pickRandomFailCode → acc = 1.0 so falls through to '99'

        const job = makeJob({ paymentId: 'pay-5', amount: '100', providerTxnId: 'MOCK-T0001' });
        await proc.process(job);

        const [, payload] = paymentService.handleWebhook.mock.calls[0];
        expect(['51', '24', '11', '07', '99']).toContain(payload['mock_ResponseCode']);
        jest.spyOn(Math, 'random').mockRestore();
    });
});
