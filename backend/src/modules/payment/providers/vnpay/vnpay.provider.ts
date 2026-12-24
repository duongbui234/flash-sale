import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import * as crypto from 'crypto';
import { PaymentProvider as PaymentProviderEnum, Prisma } from 'src/generated/prisma/client';
import { CircuitBreakerService } from '../../../../resilience/circuit-breaker.service';

import {
    IPaymentProvider,
    CreatePaymentRequest,
    CreatePaymentResult,
    WebhookVerificationResult,
    RefundRequest,
    RefundResult,
    PaymentStatusResult,
} from '../payment-provider.interface';
import { VNPayConfig } from './vnpay.config';
import { VNPaySigner } from './vnpay.signer';
import { classifyVnpayRefund, isCircuitOpenError } from '../refund-outcome';
import type { VNPayPaymentParams, VNPayRefundParams } from './vnpay.types';

@Injectable()
export class VNPayProvider implements IPaymentProvider {
    readonly name = PaymentProviderEnum.VNPAY;
    private readonly logger = new Logger(VNPayProvider.name);
    private signer: VNPaySigner | null = null;

    /** API refund dùng chung timeout HTTP `VNPAY_API_TIMEOUT_MS`. */
    get refundTimeoutMs(): number {
        return this.config.apiTimeoutMs;
    }

    constructor(
        private readonly config: VNPayConfig,
        private readonly httpService: HttpService,
        private readonly cb: CircuitBreakerService,
    ) {}

    // Lazy-init signer — config có thể chưa set ở dev nếu chưa register sandbox
    private getSigner(): VNPaySigner {
        if (!this.signer) {
            this.signer = new VNPaySigner(this.config.hashSecret);
        }
        return this.signer;
    }

    createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult> {
        // Hạn lấy đúng payments.expired_at đã kẹp theo hạn đơn (spec SP4b §5.2), kể cả khi dựng lại URL.
        const expireDate = request.expiresAt;

        // CRITICAL: amount × 100 (VNPay smallest unit)
        const vnpAmount = request.amount.mul(100).toFixed(0);

        const params: VNPayPaymentParams = {
            vnp_Version: '2.1.0',
            vnp_Command: 'pay',
            vnp_TmnCode: this.config.tmnCode,
            vnp_Locale: request.locale ?? this.config.locale,
            vnp_CurrCode: request.currencyCode,
            vnp_TxnRef: request.paymentId,
            vnp_OrderInfo: request.orderDescription,
            vnp_OrderType: 'other',
            vnp_Amount: vnpAmount,
            vnp_ReturnUrl: request.returnUrl,
            vnp_IpAddr: request.clientIpAddress,
            // = payments.created_at cho mọi URL của payment (spec SP4b §5.3): lúc hoàn gửi lại đúng ngày này.
            vnp_CreateDate: VNPaySigner.formatVNDate(request.createdAt),
            vnp_ExpireDate: VNPaySigner.formatVNDate(expireDate),
        };
        if (this.config.ipnUrl) {
            params.vnp_NotifyUrl = this.config.ipnUrl;
        }

        const paymentUrl = this.getSigner().buildPaymentUrl(this.config.baseUrl, params);
        return Promise.resolve({
            paymentUrl,
            providerTxnId: undefined,
            expiresAt: expireDate,
        });
    }

    verifyWebhook(payload: Record<string, string>): WebhookVerificationResult {
        const isValidSignature = this.getSigner().verifyHmac(payload);
        const responseCode = payload['vnp_ResponseCode'] || '';
        const txnStatus = payload['vnp_TransactionStatus'] || '';

        return {
            isValid: isValidSignature,
            paymentId: payload['vnp_TxnRef'] || '',
            providerTxnId: payload['vnp_TransactionNo'] || '',
            // Convert back from smallest unit
            amount: new Prisma.Decimal(payload['vnp_Amount'] || '0').div(100),
            isSuccess: responseCode === '00' && txnStatus === '00',
            responseCode,
            rawData: { ...payload },
        };
    }

    async refund(request: RefundRequest): Promise<RefundResult> {
        const now = new Date();
        const params: VNPayRefundParams = {
            vnp_RequestId: crypto.randomUUID(),
            vnp_Version: '2.1.0',
            vnp_Command: 'refund',
            vnp_TmnCode: this.config.tmnCode,
            vnp_TransactionType: request.fullRefund ? '02' : '03',
            vnp_TxnRef: request.paymentId,
            vnp_Amount: request.amount.mul(100).toFixed(0),
            vnp_TransactionNo: request.providerTxnId,
            // Phải là vnp_CreateDate của lượt pay gốc (tài liệu VNPay), không phải giờ gọi hoàn.
            vnp_TransactionDate: VNPaySigner.formatVNDate(request.originalCreatedAt),
            vnp_CreateBy: request.initiatedBy,
            vnp_CreateDate: VNPaySigner.formatVNDate(now),
            vnp_IpAddr: request.clientIpAddress,
            vnp_OrderInfo: `Refund: ${request.reason}`.slice(0, 250),
        };

        const signedPayload = this.getSigner().buildRefundPayload(params);

        try {
            // Phase 13 — CB protection (Pattern C, no auto-retry — payment non-idempotent).
            const result = await this.cb.fire('vnpay-charge', async () => {
                const response = await firstValueFrom(
                    this.httpService.post<Record<string, unknown>>(this.config.apiUrl, signedPayload, {
                        timeout: this.config.apiTimeoutMs,
                        headers: { 'Content-Type': 'application/json' },
                    }),
                );
                return response.data;
            });
            const body: Record<string, unknown> =
                result !== null && typeof result === 'object' && !Array.isArray(result) ? result : { body: result };
            const rawCode = body['vnp_ResponseCode'];
            const rawTxnNo = body['vnp_TransactionNo'];
            const responseCode = typeof rawCode === 'string' || typeof rawCode === 'number' ? String(rawCode) : '';
            const providerTxnId = typeof rawTxnNo === 'string' || typeof rawTxnNo === 'number' ? String(rawTxnNo) : '';
            const outcome = classifyVnpayRefund(responseCode === '' ? undefined : responseCode);
            const success = outcome === 'SUCCEEDED';

            return {
                outcome,
                success,
                providerRefundId: success ? providerTxnId : undefined,
                errorCode: success ? undefined : responseCode,
                errorMessage: success ? undefined : `VNPay refund failed: code=${responseCode}`,
                rawResponse: body,
            };
        } catch (error) {
            const err = error as Error;
            if (isCircuitOpenError(error)) {
                // Breaker mở: request chưa gửi ⇒ cổng chưa nhận gì, từ chối rõ ràng.
                this.logger.warn(`VNPay refund not sent, circuit open: ${err.message}`);
                return {
                    outcome: 'DECLINED',
                    success: false,
                    errorCode: 'CIRCUIT_OPEN',
                    errorMessage: err.message,
                    rawResponse: { error: err.message },
                };
            }
            this.logger.error(`VNPay refund API failed: ${err.message}`, err.stack);
            return {
                outcome: 'UNKNOWN',
                success: false,
                errorCode: 'NETWORK_ERROR',
                errorMessage: err.message,
                rawResponse: { error: err.message },
            };
        }
    }

    getPaymentStatus(providerTxnId: string): Promise<PaymentStatusResult> {
        // Phase 8: stub. Phase 13 reconciliation cron sẽ impl
        this.logger.warn(`getPaymentStatus called for ${providerTxnId} — stub implementation`);
        return Promise.resolve({ status: 'PENDING', rawResponse: { stub: true, providerTxnId } });
    }
}
