import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { randomUUID } from 'crypto';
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
import { MoMoConfig } from './momo.config';
import { MoMoSigner } from './momo.signer';
import { getMoMoErrorMessage, isSuccessCode, MOMO_RESPONSE_CODE_MAP } from './momo-response-codes';
import { classifyMomoRefund, isCircuitOpenError } from '../refund-outcome';
import type {
    MoMoCreatePaymentRequest,
    MoMoCreatePaymentResponse,
    MoMoRefundRequest,
    MoMoRefundResponse,
    MoMoQueryRequest,
    MoMoQueryResponse,
} from './momo.types';

// Timeout cho từng API — refund chậm hơn vì phía MoMo cần kiểm tra giao dịch gốc
const CREATE_TIMEOUT_MS = 10_000;
const QUERY_TIMEOUT_MS = 10_000;
const REFUND_TIMEOUT_MS = 15_000;

// Provider page expiry — MoMo mặc định 15 phút cho captureWallet
const PROVIDER_EXPIRY_MS = 15 * 60 * 1000;

@Injectable()
export class MoMoProvider implements IPaymentProvider {
    readonly name = PaymentProviderEnum.MOMO;
    readonly refundTimeoutMs = REFUND_TIMEOUT_MS;
    private readonly logger = new Logger(MoMoProvider.name);

    constructor(
        private readonly config: MoMoConfig,
        private readonly signer: MoMoSigner,
        private readonly httpService: HttpService,
        private readonly cb: CircuitBreakerService,
    ) {}

    async createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult> {
        // MoMo amount là VND integer (không có decimal). Round để loại float artifact.
        const amount = Math.round(request.amount.toNumber());
        const requestId = randomUUID();

        // Tham số cần ký — fixed list, alphabetical theo MoMo docs
        const signaturePayload = {
            accessKey: this.config.accessKey,
            amount: amount.toString(),
            extraData: '',
            ipnUrl: this.config.ipnUrl,
            orderId: request.paymentId,
            orderInfo: request.orderDescription,
            partnerCode: this.config.partnerCode,
            redirectUrl: this.config.redirectUrl,
            requestId,
            requestType: 'captureWallet' as const,
        };
        const signature = this.signer.signCreatePayment(signaturePayload, this.config.secretKey);

        // Body gửi sang MoMo — KHÔNG có accessKey (chỉ dùng để sign)
        const body: MoMoCreatePaymentRequest = {
            partnerCode: this.config.partnerCode,
            requestId,
            amount,
            orderId: request.paymentId,
            orderInfo: request.orderDescription,
            redirectUrl: this.config.redirectUrl,
            ipnUrl: this.config.ipnUrl,
            requestType: 'captureWallet',
            extraData: '',
            // MoMo SDK chỉ accept 'vi' | 'en' — convert 'vn' từ VNPay locale
            lang: request.locale === 'en' ? 'en' : 'vi',
            signature,
        };

        let response: MoMoCreatePaymentResponse;
        try {
            // Phase 13 — CB protection (Pattern C, no auto-retry — payment is non-idempotent
            // without an idempotency key; double-charge risk if response lost mid-flight).
            response = await this.cb.fire('momo-charge', async () => {
                const httpResponse = await firstValueFrom(
                    this.httpService.post<MoMoCreatePaymentResponse>(this.config.endpoint, body, {
                        timeout: CREATE_TIMEOUT_MS,
                        headers: { 'Content-Type': 'application/json' },
                    }),
                );
                return httpResponse.data;
            });
        } catch (error) {
            const err = error as Error;
            this.logger.error(`MoMo createPayment HTTP failed: ${err.message}`, err.stack);
            throw new BadGatewayException(`MoMo createPayment failed: ${err.message}`);
        }

        // resultCode = 0: tạo URL thành công (chưa phải payment success)
        // resultCode khác: lỗi tạo URL — throw để service compensate
        if (response.resultCode !== 0) {
            const message = getMoMoErrorMessage(response.resultCode);
            this.logger.error(
                `MoMo createPayment rejected: code=${response.resultCode} message=${response.message ?? message}`,
            );
            throw new BadGatewayException(`MoMo createPayment failed: ${message} (code=${response.resultCode})`);
        }

        if (!response.payUrl) {
            this.logger.error(`MoMo createPayment missing payUrl: ${JSON.stringify(response)}`);
            throw new BadGatewayException('MoMo createPayment failed: missing payUrl in response');
        }

        return {
            paymentUrl: response.payUrl,
            // requestId là id MoMo dùng cho query/refund tham chiếu request gốc
            providerTxnId: response.requestId,
            expiresAt: new Date(Date.now() + PROVIDER_EXPIRY_MS),
        };
    }

    verifyWebhook(payload: Record<string, string>): WebhookVerificationResult {
        // Controller stringify mọi value trước khi pass (interface yêu cầu Record<string, string>)
        // — số như amount/transId/resultCode/responseTime đều ở dạng string ở đây
        const signature = payload['signature'] ?? '';

        // Build signature payload — signer accept string | number cho amount/transId/resultCode/responseTime
        const signaturePayload = {
            accessKey: this.config.accessKey,
            amount: payload['amount'] ?? '',
            extraData: payload['extraData'] ?? '',
            message: payload['message'] ?? '',
            orderId: payload['orderId'] ?? '',
            orderInfo: payload['orderInfo'] ?? '',
            orderType: payload['orderType'] ?? '',
            partnerCode: payload['partnerCode'] ?? '',
            payType: payload['payType'] ?? '',
            requestId: payload['requestId'] ?? '',
            responseTime: payload['responseTime'] ?? '',
            resultCode: payload['resultCode'] ?? '',
            transId: payload['transId'] ?? '',
        };

        const isValid = this.signer.verifyIpnSignature(signaturePayload, this.config.secretKey, signature);
        const resultCode = Number(payload['resultCode']);
        const isSuccess = Number.isFinite(resultCode) && isSuccessCode(resultCode);

        return {
            isValid,
            paymentId: payload['orderId'] ?? '',
            providerTxnId: payload['transId'] ?? '',
            // MoMo amount đã là VND integer — không cần chia 100
            amount: new Prisma.Decimal(payload['amount'] ?? '0'),
            isSuccess,
            responseCode: payload['resultCode'] ?? '',
            rawData: { ...payload },
        };
    }

    async refund(request: RefundRequest): Promise<RefundResult> {
        // Refund yêu cầu transId integer — providerTxnId trong DB là transId đã stringify
        const transId = Number(request.providerTxnId);
        if (!Number.isFinite(transId)) {
            this.logger.error(`MoMo refund: invalid providerTxnId=${request.providerTxnId}`);
            // Kiểm tra cục bộ hỏng, chưa gửi gì ⇒ từ chối rõ ràng.
            return {
                outcome: 'DECLINED',
                success: false,
                errorCode: 'INVALID_TXN_ID',
                errorMessage: `providerTxnId không phải số hợp lệ: ${request.providerTxnId}`,
                rawResponse: { providerTxnId: request.providerTxnId },
            };
        }

        const amount = Math.round(request.amount.toNumber());
        const requestId = randomUUID();
        // MoMo description giới hạn 200 chars
        const description = `Refund: ${request.reason}`.slice(0, 200);

        const signaturePayload = {
            accessKey: this.config.accessKey,
            amount: amount.toString(),
            description,
            orderId: request.paymentId,
            partnerCode: this.config.partnerCode,
            requestId,
            transId: transId.toString(),
        };
        const signature = this.signer.signRefund(signaturePayload, this.config.secretKey);

        const body: MoMoRefundRequest = {
            partnerCode: this.config.partnerCode,
            orderId: request.paymentId,
            requestId,
            amount,
            transId,
            lang: 'vi',
            description,
            signature,
        };

        try {
            const data = await this.cb.fire('momo-charge', async () => {
                const httpResponse = await firstValueFrom(
                    this.httpService.post<MoMoRefundResponse>(this.config.refundEndpoint, body, {
                        timeout: REFUND_TIMEOUT_MS,
                        headers: { 'Content-Type': 'application/json' },
                    }),
                );
                return httpResponse.data;
            });
            const resultCode =
                data !== null && typeof data === 'object' && typeof data.resultCode === 'number'
                    ? data.resultCode
                    : undefined;
            const outcome = classifyMomoRefund(resultCode);
            const success = outcome === 'SUCCEEDED';
            const rawResponse: Record<string, unknown> =
                data !== null && typeof data === 'object' ? data : { body: data };

            return {
                outcome,
                success,
                providerRefundId: success && data.transId !== undefined ? String(data.transId) : undefined,
                errorCode: success ? undefined : String(resultCode ?? ''),
                errorMessage: success
                    ? undefined
                    : resultCode === undefined
                      ? 'MoMo refund: không đọc được resultCode'
                      : (data.message ?? getMoMoErrorMessage(resultCode)),
                rawResponse,
            };
        } catch (error) {
            const err = error as Error;
            if (isCircuitOpenError(error)) {
                // Breaker mở: request chưa gửi ⇒ cổng chưa nhận gì, từ chối rõ ràng.
                this.logger.warn(`MoMo refund not sent, circuit open: ${err.message}`);
                return {
                    outcome: 'DECLINED',
                    success: false,
                    errorCode: 'CIRCUIT_OPEN',
                    errorMessage: err.message,
                    rawResponse: { error: err.message },
                };
            }
            this.logger.error(`MoMo refund API failed: ${err.message}`, err.stack);
            return {
                outcome: 'UNKNOWN',
                success: false,
                errorCode: 'HTTP_ERROR',
                errorMessage: err.message,
                rawResponse: { error: err.message },
            };
        }
    }

    async getPaymentStatus(providerTxnId: string): Promise<PaymentStatusResult> {
        // MoMo query API dùng orderId (= Payment.id ở DB), KHÔNG phải transId
        // → Convention ở đây: providerTxnId param chính là orderId
        const orderId = providerTxnId;
        const requestId = randomUUID();

        const signaturePayload = {
            accessKey: this.config.accessKey,
            orderId,
            partnerCode: this.config.partnerCode,
            requestId,
        };
        const signature = this.signer.signQuery(signaturePayload, this.config.secretKey);

        const body: MoMoQueryRequest = {
            partnerCode: this.config.partnerCode,
            requestId,
            orderId,
            lang: 'vi',
            signature,
        };

        try {
            const data = await this.cb.fire('momo-charge', async () => {
                const httpResponse = await firstValueFrom(
                    this.httpService.post<MoMoQueryResponse>(this.config.queryEndpoint, body, {
                        timeout: QUERY_TIMEOUT_MS,
                        headers: { 'Content-Type': 'application/json' },
                    }),
                );
                return httpResponse.data;
            });
            const info = MOMO_RESPONSE_CODE_MAP[data.resultCode];
            const status: PaymentStatusResult['status'] = info?.status ?? 'PENDING';

            return {
                status,
                rawResponse: data as unknown as Record<string, unknown>,
            };
        } catch (error) {
            const err = error as Error;
            this.logger.error(`MoMo query API failed: ${err.message}`, err.stack);
            // Query fail không throw — Phase 13 reconciliation cron sẽ retry
            return {
                status: 'PENDING',
                rawResponse: { error: err.message },
            };
        }
    }
}
