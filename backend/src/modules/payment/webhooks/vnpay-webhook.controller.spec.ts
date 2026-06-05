import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { VNPayWebhookController } from './vnpay-webhook.controller';
import { PaymentService } from '../payment.service';

describe('VNPayWebhookController', () => {
    let controller: VNPayWebhookController;
    let paymentService: DeepMockProxy<PaymentService>;

    beforeEach(async () => {
        paymentService = mockDeep<PaymentService>();

        const module = await Test.createTestingModule({
            controllers: [VNPayWebhookController],
            providers: [{ provide: PaymentService, useValue: paymentService }],
        }).compile();

        controller = module.get(VNPayWebhookController);
    });

    describe('handleIPN', () => {
        it('returns RspCode 00 on success', async () => {
            paymentService.handleWebhook.mockResolvedValue({ rspCode: '00', message: 'Success' });
            const result = await controller.handleIPN({ vnp_TxnRef: 'p1', vnp_ResponseCode: '00' });
            expect(result).toEqual({ RspCode: '00', Message: 'Success' });
        });

        it('returns RspCode 97 on invalid signature', async () => {
            paymentService.handleWebhook.mockResolvedValue({ rspCode: '97', message: 'Invalid signature' });
            const result = await controller.handleIPN({ vnp_TxnRef: 'p1', vnp_ResponseCode: '99' });
            expect(result).toEqual({ RspCode: '97', Message: 'Invalid signature' });
        });

        it('returns RspCode 99 on unhandled error', async () => {
            paymentService.handleWebhook.mockRejectedValue(new Error('crash'));
            const result = await controller.handleIPN({ vnp_TxnRef: 'p1', vnp_ResponseCode: '00' });
            expect(result).toEqual({ RspCode: '99', Message: 'Internal error' });
        });

        it('passes VNPAY provider to handleWebhook', async () => {
            paymentService.handleWebhook.mockResolvedValue({ rspCode: '00', message: 'ok' });
            await controller.handleIPN({ vnp_TxnRef: 'p1' });
            expect(paymentService.handleWebhook).toHaveBeenCalledWith('VNPAY', { vnp_TxnRef: 'p1' });
        });
    });

    describe('handleReturn', () => {
        it('returns success=true when both codes are 00', () => {
            const result = controller.handleReturn({
                vnp_ResponseCode: '00',
                vnp_TransactionStatus: '00',
                vnp_TxnRef: 'p1',
                vnp_TransactionNo: 'txn-1',
            });
            expect(result.success).toBe(true);
            expect(result.paymentId).toBe('p1');
            expect(result.providerTxnId).toBe('txn-1');
        });

        it('returns success=false when responseCode != 00', () => {
            const result = controller.handleReturn({
                vnp_ResponseCode: '24',
                vnp_TransactionStatus: '02',
                vnp_TxnRef: 'p2',
                vnp_TransactionNo: '',
            });
            expect(result.success).toBe(false);
            expect(result.responseCode).toBe('24');
        });

        it('returns success=false when transactionStatus != 00', () => {
            const result = controller.handleReturn({
                vnp_ResponseCode: '00',
                vnp_TransactionStatus: '02',
                vnp_TxnRef: 'p3',
                vnp_TransactionNo: 'txn-3',
            });
            expect(result.success).toBe(false);
        });

        it('handles empty query gracefully', () => {
            const result = controller.handleReturn({});
            expect(result.success).toBe(false);
            expect(result.paymentId).toBeUndefined();
        });
    });
});
