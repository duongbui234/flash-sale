import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import request from 'supertest';
import { PaymentProvider } from 'src/generated/prisma/client';

import { MoMoWebhookController } from './momo-webhook.controller';
import { PaymentService } from '../payment.service';
import type { MoMoIpnPayload } from '../providers/momo/momo.types';

type SupertestServer = Parameters<typeof request>[0];

describe('MoMoWebhookController', () => {
    let app: INestApplication;
    let httpServer: SupertestServer;
    // Mock PaymentService — chỉ stub method handleWebhook
    const mockPaymentService = {
        handleWebhook: jest.fn(),
    };

    // Helper: build IPN payload mẫu
    const buildIpnBody = (override: Partial<MoMoIpnPayload> = {}): MoMoIpnPayload => ({
        partnerCode: 'MOMO_TEST',
        orderId: 'pay_abc123',
        requestId: 'req_xyz789',
        amount: 100000,
        orderInfo: 'Thanh toan don hang',
        orderType: 'momo_wallet',
        transId: 1234567890,
        resultCode: 0,
        message: 'Successful',
        payType: 'qr',
        responseTime: Date.now(),
        extraData: '',
        signature: 'fake-signature-hex',
        ...override,
    });

    beforeEach(async () => {
        // Reset mock trước mỗi test
        mockPaymentService.handleWebhook.mockReset();

        const module: TestingModule = await Test.createTestingModule({
            controllers: [MoMoWebhookController],
            providers: [{ provide: PaymentService, useValue: mockPaymentService }, Reflector],
        }).compile();

        app = module.createNestApplication();
        await app.init();
        httpServer = app.getHttpServer() as SupertestServer;
    });

    afterEach(async () => {
        await app.close();
    });

    it('POST /webhooks/momo/ipn — body valid → gọi handleWebhook và return 204', async () => {
        mockPaymentService.handleWebhook.mockResolvedValue({ rspCode: '00', message: 'Confirm Success' } as never);
        const body = buildIpnBody();

        await request(httpServer).post('/webhooks/momo/ipn').send(body).expect(HttpStatus.NO_CONTENT);

        expect(mockPaymentService.handleWebhook).toHaveBeenCalledTimes(1);
        const [providerArg, payloadArg] = mockPaymentService.handleWebhook.mock.calls[0] as [
            PaymentProvider,
            Record<string, string>,
        ];
        expect(providerArg).toBe(PaymentProvider.MOMO);
        // Mọi field phải là string sau khi convert
        expect(payloadArg.orderId).toBe('pay_abc123');
        expect(payloadArg.amount).toBe('100000');
        expect(payloadArg.resultCode).toBe('0');
        expect(payloadArg.transId).toBe('1234567890');
    });

    it('PaymentService throw → exception propagate, NestJS trả 500', async () => {
        mockPaymentService.handleWebhook.mockRejectedValue(new Error('DB connection lost') as never);
        const body = buildIpnBody();

        // Khi service throw thật (không phải invalid sig), NestJS exception filter trả 500.
        // MoMo sẽ retry (OK) — không vấn đề gì.
        await request(httpServer).post('/webhooks/momo/ipn').send(body).expect(HttpStatus.INTERNAL_SERVER_ERROR);
    });

    it('Body có field null/undefined → controller convert thành string ""', async () => {
        mockPaymentService.handleWebhook.mockResolvedValue({ rspCode: '00', message: 'OK' } as never);
        // Build body với field null/undefined trong payType và extraData
        const body = {
            ...buildIpnBody(),
            payType: null as unknown as string,
            extraData: undefined as unknown as string,
        };

        await request(httpServer).post('/webhooks/momo/ipn').send(body).expect(HttpStatus.NO_CONTENT);

        expect(mockPaymentService.handleWebhook).toHaveBeenCalledTimes(1);
        const [, payloadArg] = mockPaymentService.handleWebhook.mock.calls[0] as [
            PaymentProvider,
            Record<string, string>,
        ];
        // null/undefined → '' (không phải 'null'/'undefined')
        // Lưu ý: JSON.parse(JSON.stringify(undefined)) drop key, nên chỉ test null thực sự.
        expect(payloadArg.payType).toBe('');
    });

    it('Idempotent replay (service trả ALREADY_PROCESSED) → vẫn 204', async () => {
        // Service handle replay bằng return value, KHÔNG throw → controller phải trả 204 bình thường
        mockPaymentService.handleWebhook.mockResolvedValue({
            rspCode: '02',
            message: 'Order already confirmed',
        } as never);
        const body = buildIpnBody();

        await request(httpServer).post('/webhooks/momo/ipn').send(body).expect(HttpStatus.NO_CONTENT);

        expect(mockPaymentService.handleWebhook).toHaveBeenCalledTimes(1);
    });

    it('Service trả INVALID_SIGNATURE (no throw) → vẫn 204', async () => {
        // Per payment.service.ts: signature sai trả WEBHOOK_RESPONSE.INVALID_SIGNATURE — KHÔNG throw
        mockPaymentService.handleWebhook.mockResolvedValue({
            rspCode: '97',
            message: 'Invalid signature',
        } as never);
        const body = buildIpnBody({ signature: 'tampered-signature' });

        await request(httpServer).post('/webhooks/momo/ipn').send(body).expect(HttpStatus.NO_CONTENT);

        expect(mockPaymentService.handleWebhook).toHaveBeenCalledTimes(1);
    });
});
