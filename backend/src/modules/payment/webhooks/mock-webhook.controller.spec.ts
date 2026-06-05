import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { MockWebhookController } from './mock-webhook.controller';
import { PaymentService } from '../payment.service';

describe('MockWebhookController', () => {
    let controller: MockWebhookController;
    let paymentService: DeepMockProxy<PaymentService>;
    const originalEnv = process.env.NODE_ENV;

    beforeEach(async () => {
        paymentService = mockDeep<PaymentService>();
        const module = await Test.createTestingModule({
            controllers: [MockWebhookController],
            providers: [{ provide: PaymentService, useValue: paymentService }],
        }).compile();
        controller = module.get(MockWebhookController);
    });

    afterEach(() => {
        process.env.NODE_ENV = originalEnv;
    });

    describe('handleIPN', () => {
        it('returns disabled response in production', async () => {
            process.env.NODE_ENV = 'production';
            const result = await controller.handleIPN({ mock_TxnRef: 'p1' });
            expect(result).toEqual({ RspCode: '99', Message: 'Mock disabled in production' });
            expect(paymentService.handleWebhook).not.toHaveBeenCalled();
        });

        it('calls handleWebhook with MOCK in non-production', async () => {
            process.env.NODE_ENV = 'test';
            paymentService.handleWebhook.mockResolvedValue({ rspCode: '00', message: 'Success' });
            const result = await controller.handleIPN({ mock_TxnRef: 'pay-1', mock_ResponseCode: '00' });
            expect(paymentService.handleWebhook).toHaveBeenCalledWith('MOCK', {
                mock_TxnRef: 'pay-1',
                mock_ResponseCode: '00',
            });
            expect(result).toEqual({ RspCode: '00', Message: 'Success' });
        });

        it('passes full body to handleWebhook', async () => {
            process.env.NODE_ENV = 'development';
            paymentService.handleWebhook.mockResolvedValue({ rspCode: '04', message: 'Amount mismatch' });
            await controller.handleIPN({ mock_TxnRef: 'p2', mock_SecureHash: 'abc' });
            expect(paymentService.handleWebhook).toHaveBeenCalledWith('MOCK', {
                mock_TxnRef: 'p2',
                mock_SecureHash: 'abc',
            });
        });
    });
});
