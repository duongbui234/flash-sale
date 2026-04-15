# Phase 8: Payment Integration — VNPay + MoMo

> **DEP:** Phase 7 (Order System — DONE), Phase 6 (Cart — DONE)
> **Stack:** NestJS, Prisma, PostgreSQL, Redis, BullMQ
> **Patterns:** Provider Abstraction, Outbox Pattern, Idempotent Webhook, HMAC Verification

> **Quy ước viết code**: Comment trong code bằng tiếng Anh. Mọi giải thích, phân tích bên ngoài code bằng tiếng Việt.

---

## Mục lục

1. [8.1 Payment Models (Prisma)](#81-payment-models-prisma)
2. [8.2 Payment Provider Abstraction](#82-payment-provider-abstraction)
3. [8.3 VNPay Provider](#83-vnpay-provider)
4. [8.4 MoMo Provider (Optional)](#84-momo-provider-optional)
5. [8.5 Payment Service](#85-payment-service)
6. [8.6 Webhook Controller](#86-webhook-controller)
7. [8.7 Payment Timeout & Expiry](#87-payment-timeout--expiry)
8. [8.8 Environment Configuration](#88-environment-configuration)
9. [8.9 DTOs & Validation](#89-dtos--validation)
10. [8.10 Module Wiring & Integration](#810-module-wiring--integration)
11. [Danh sách file & Thứ tự triển khai](#danh-sách-file--thứ-tự-triển-khai)
12. [Pitfalls & Gotchas](#pitfalls--gotchas)
13. [Interview HOT Questions](#interview-hot-questions)

---

## Bối cảnh kiến trúc

Trong mô hình Flash Sale E-Commerce kiểu Shopee, khách mua từ **nhiều shop** trong một lượt checkout. Hệ thống tạo **nhiều Order** (mỗi order thuộc một shop), nhưng thanh toán **một lần duy nhất** qua `groupId`.

```
Cart (nhiều shop) ──checkout──> Order A (shop 1) ─┐
                                Order B (shop 2) ─┤── groupId = "abc-123"
                                Order C (shop 3) ─┘
                                      │
                              Payment (groupId = "abc-123")
                              amount = sum(A + B + C)
                                      │
                              VNPay / MoMo redirect
                         ┌────────────┴────────────┐
                    SUCCESS                    FAILED
                    Update all orders PAID     Cancel all orders
```

---

## 8.1 Payment Models (Prisma)

### 8.1.1 Tại sao cần 2 bảng (Payment + PaymentTransaction)?

Một Payment trải qua **nhiều giao dịch** với gateway: CHARGE lần 1 fail → CHARGE lần 2 thành công → REFUND. Bảng `PaymentTransaction` là **audit log** cho mọi tương tác, lưu raw request/response để debug khi có dispute.

### 8.1.2 Prisma Schema

**File**: `backend/prisma/models/payment.prisma`

```prisma
model Payment {
  id            String   @id @default(uuid())
  groupId       String   @map("group_id")     // Link đến Order.groupId
  userId        String   @map("user_id")
  amount        Decimal  @db.Decimal(19, 4)
  currencyCode  String   @default("VND") @map("currency_code")
  provider      String                        // VNPAY, MOMO
  providerTxnId String?  @unique @map("provider_txn_id")
  status        String   @default("PENDING")  // PENDING → COMPLETED | FAILED | EXPIRED → REFUNDED
  paidAt        DateTime? @map("paid_at")
  expiredAt     DateTime  @map("expired_at")  // 15 phút kể từ lúc tạo
  metadata      Json?
  createdAt     DateTime @default(now()) @map("created_at")
  updatedAt     DateTime @updatedAt @map("updated_at")
  transactions  PaymentTransaction[]

  @@map("payments")
  @@index([groupId])
  @@index([userId])
  @@index([status, expiredAt]) // For timeout cron: WHERE status=PENDING AND expiredAt < now()
}

model PaymentTransaction {
  id          String   @id @default(uuid())
  paymentId   String   @map("payment_id")
  type        String                        // CHARGE, REFUND, WEBHOOK
  amount      Decimal  @db.Decimal(19, 4)
  providerRef String?  @map("provider_ref")
  rawRequest  Json?    @map("raw_request")
  rawResponse Json?    @map("raw_response")
  status      String                        // SUCCESS, FAILED
  createdAt   DateTime @default(now()) @map("created_at")
  payment     Payment  @relation(fields: [paymentId], references: [id])

  @@map("payment_transactions")
  @@index([paymentId])
}
```

### 8.1.3 Giải thích field quan trọng

| Field | Mục đích | Lưu ý |
|-------|----------|-------|
| `groupId` | Liên kết 1 Payment : N Orders | KHÔNG FK vì `relationMode = "prisma"` |
| `providerTxnId` | ID giao dịch từ VNPay/MoMo | `@unique` đảm bảo **idempotent** webhook |
| `expiredAt` | Thời hạn thanh toán | Mặc định 15 phút — cron job sẽ chuyển sang EXPIRED |
| `Decimal(19,4)` | Tương thích đa tiền tệ | Nhất quán với Order model, tránh float precision error |

### 8.1.4 Payment Status State Machine

```
PENDING ──webhook success──> COMPLETED ──refund──> REFUNDED
   │──webhook fail──> FAILED
   │──cron expire──> EXPIRED
```

**Quy tắc**: FAILED/EXPIRED **không thể** chuyển thành COMPLETED — phải tạo Payment mới.

---

## 8.2 Payment Provider Abstraction

### 8.2.1 Tại sao cần abstraction?

Khi business thêm MoMo/ZaloPay hoặc chuyển provider, chỉ cần tạo class mới implement `IPaymentProvider` — không sửa PaymentService. Factory cho phép khách **chọn** provider tại checkout (runtime switching).

### 8.2.2 Interface

**File**: `backend/src/modules/payment/providers/payment-provider.interface.ts`

```typescript
import { Decimal } from '@prisma/client/runtime/library';

export interface CreatePaymentRequest {
  paymentId: string;
  amount: Decimal;
  currencyCode: string;
  orderDescription: string;
  clientIpAddress: string;
  returnUrl: string;
  locale?: string;
}

export interface CreatePaymentResult {
  paymentUrl: string;
  providerTxnId?: string;
}

export interface WebhookVerificationResult {
  isValid: boolean;
  providerTxnId: string;
  paymentId: string;
  amount: Decimal;
  isSuccess: boolean;
  responseCode: string;
  rawData: Record<string, unknown>;
}

export interface RefundRequest {
  paymentId: string;
  providerTxnId: string;
  amount: Decimal;
  reason: string;
  clientIpAddress: string;
}

export interface RefundResult {
  success: boolean;
  providerRefundId?: string;
  errorMessage?: string;
  rawResponse: Record<string, unknown>;
}

export interface IPaymentProvider {
  readonly providerName: string;
  createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult>;
  verifyWebhook(payload: Record<string, string>): WebhookVerificationResult;
  refund(request: RefundRequest): Promise<RefundResult>;
  getPaymentStatus(providerTxnId: string): Promise<{
    status: 'SUCCESS' | 'FAILED' | 'PENDING';
    rawResponse: Record<string, unknown>;
  }>;
}
```

`verifyWebhook` là **synchronous** vì chỉ tính HMAC hash — không gọi API bên ngoài. Webhook handler phải phản hồi nhanh (VNPay timeout 15 giây).

### 8.2.3 Provider Factory

**File**: `backend/src/modules/payment/providers/payment-provider.factory.ts`

```typescript
import { Injectable, BadRequestException } from '@nestjs/common';
import { IPaymentProvider } from './payment-provider.interface';
import { VNPayProvider } from './vnpay.provider';

@Injectable()
export class PaymentProviderFactory {
  private readonly providers: Map<string, IPaymentProvider>;

  constructor(private readonly vnpayProvider: VNPayProvider) {
    this.providers = new Map();
    this.providers.set('VNPAY', this.vnpayProvider);
  }

  getProvider(providerName: string): IPaymentProvider {
    const provider = this.providers.get(providerName.toUpperCase());
    if (!provider) {
      throw new BadRequestException(
        `Provider "${providerName}" not supported. Available: ${[...this.providers.keys()].join(', ')}`,
      );
    }
    return provider;
  }

  getAvailableProviders(): string[] {
    return [...this.providers.keys()];
  }
}
```

---

## 8.3 VNPay Provider

### 8.3.1 VNPay Flow

```
1. Merchant tạo URL với HMAC-SHA512 → 2. Redirect khách đến VNPay
→ 3. Khách nhập thẻ/quét QR → 4. VNPay xử lý
→ 5. VNPay gọi IPN webhook (server-to-server) ← XỬ LÝ LOGIC Ở ĐÂY
→ 6. VNPay redirect khách về returnUrl ← CHỈ HIỂN THỊ
```

**Bước 5 và 6 ĐỘC LẬP** — IPN có thể đến trước hoặc sau redirect.

### 8.3.2 Implementation

**File**: `backend/src/modules/payment/providers/vnpay.provider.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { Decimal } from '@prisma/client/runtime/library';
import {
  IPaymentProvider, CreatePaymentRequest, CreatePaymentResult,
  WebhookVerificationResult, RefundRequest, RefundResult,
} from './payment-provider.interface';

@Injectable()
export class VNPayProvider implements IPaymentProvider {
  readonly providerName = 'VNPAY';
  private readonly logger = new Logger(VNPayProvider.name);
  private readonly tmnCode: string;
  private readonly hashSecret: string;
  private readonly baseUrl: string;
  private readonly apiUrl: string;

  constructor(private readonly configService: ConfigService) {
    this.tmnCode = this.configService.getOrThrow<string>('VNPAY_TMN_CODE');
    this.hashSecret = this.configService.getOrThrow<string>('VNPAY_HASH_SECRET');
    this.baseUrl = this.configService.getOrThrow<string>('VNPAY_BASE_URL');
    this.apiUrl = this.configService.getOrThrow<string>('VNPAY_API_URL');
  }

  /**
   * CRITICAL: vnp_Amount = actual amount × 100.
   * VNPay uses smallest currency unit. 100,000 VND → vnp_Amount = 10,000,000.
   */
  async createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult> {
    const now = new Date();
    const vnpAmount = request.amount.mul(100).toNumber();

    const params: Record<string, string> = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: this.tmnCode,
      vnp_Locale: request.locale || 'vn',
      vnp_CurrCode: request.currencyCode,
      vnp_TxnRef: request.paymentId,
      vnp_OrderInfo: request.orderDescription,
      vnp_OrderType: 'other',
      vnp_Amount: vnpAmount.toString(),
      vnp_ReturnUrl: request.returnUrl,
      vnp_IpAddr: request.clientIpAddress,
      vnp_CreateDate: this.formatDate(now),
      vnp_ExpireDate: this.formatDate(new Date(now.getTime() + 15 * 60 * 1000)),
    };

    const ipnUrl = this.configService.get<string>('VNPAY_IPN_URL');
    if (ipnUrl) params.vnp_NotifyUrl = ipnUrl;

    return { paymentUrl: this.buildSignedUrl(params) };
  }

  /**
   * Verify IPN: extract hash → remove hash fields → sort → compute HMAC → compare.
   */
  verifyWebhook(payload: Record<string, string>): WebhookVerificationResult {
    const secureHash = payload['vnp_SecureHash'];
    const paramsForSign = { ...payload };
    delete paramsForSign['vnp_SecureHash'];
    delete paramsForSign['vnp_SecureHashType'];

    const computedHash = this.computeHmac(paramsForSign);
    const isValid = secureHash === computedHash;
    const responseCode = payload['vnp_ResponseCode'] || '';

    return {
      isValid,
      providerTxnId: payload['vnp_TransactionNo'] || '',
      paymentId: payload['vnp_TxnRef'] || '',
      amount: new Decimal(payload['vnp_Amount'] || '0').div(100), // Convert back
      isSuccess: responseCode === '00',
      responseCode,
      rawData: { ...payload },
    };
  }

  async refund(request: RefundRequest): Promise<RefundResult> {
    const now = new Date();
    const params: Record<string, string> = {
      vnp_RequestId: crypto.randomUUID(),
      vnp_Version: '2.1.0',
      vnp_Command: 'refund',
      vnp_TmnCode: this.tmnCode,
      vnp_TransactionType: '02',
      vnp_TxnRef: request.paymentId,
      vnp_Amount: request.amount.mul(100).toNumber().toString(),
      vnp_TransactionNo: request.providerTxnId,
      vnp_TransactionDate: this.formatDate(now),
      vnp_CreateBy: 'system',
      vnp_CreateDate: this.formatDate(now),
      vnp_IpAddr: request.clientIpAddress,
      vnp_OrderInfo: `Refund: ${request.reason}`,
    };

    // VNPay refund uses pipe-delimited HMAC (different from payment URL)
    const dataToHash = [
      params.vnp_RequestId, params.vnp_Version, params.vnp_Command,
      params.vnp_TmnCode, params.vnp_TransactionType, params.vnp_TxnRef,
      params.vnp_Amount, params.vnp_TransactionNo, params.vnp_TransactionDate,
      params.vnp_CreateBy, params.vnp_CreateDate, params.vnp_IpAddr, params.vnp_OrderInfo,
    ].join('|');
    params.vnp_SecureHash = crypto.createHmac('sha512', this.hashSecret).update(dataToHash).digest('hex');

    try {
      const response = await fetch(this.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const result = await response.json();
      return {
        success: result.vnp_ResponseCode === '00',
        providerRefundId: result.vnp_TransactionNo,
        errorMessage: result.vnp_ResponseCode !== '00' ? `VNPay refund failed: code=${result.vnp_ResponseCode}` : undefined,
        rawResponse: result,
      };
    } catch (error) {
      return { success: false, errorMessage: error.message, rawResponse: { error: error.message } };
    }
  }

  async getPaymentStatus(providerTxnId: string) {
    // Query VNPay transaction status API — similar pattern to refund
    return { status: 'PENDING' as const, rawResponse: {} };
  }

  // ─── Private Helpers ──────────────────────────────────────────────

  private buildSignedUrl(params: Record<string, string>): string {
    const sorted = this.sortParams(params);
    const qs = this.buildQueryString(sorted);
    const hmac = crypto.createHmac('sha512', this.hashSecret).update(qs).digest('hex');
    return `${this.baseUrl}?${qs}&vnp_SecureHash=${hmac}`;
  }

  private computeHmac(params: Record<string, string>): string {
    const qs = this.buildQueryString(this.sortParams(params));
    return crypto.createHmac('sha512', this.hashSecret).update(qs).digest('hex');
  }

  private sortParams(params: Record<string, string>): [string, string][] {
    return Object.entries(params)
      .filter(([, v]) => v !== '' && v != null)
      .sort(([a], [b]) => a.localeCompare(b));
  }

  private buildQueryString(sorted: [string, string][]): string {
    return sorted.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  }

  /** VNPay requires format yyyyMMddHHmmss — NO dashes, NO colons */
  private formatDate(date: Date): string {
    const pad = (n: number) => n.toString().padStart(2, '0');
    return date.getFullYear().toString() + pad(date.getMonth() + 1) +
      pad(date.getDate()) + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
  }
}
```

### 8.3.3 VNPay Response Codes thường gặp

| Code | Ý nghĩa | Xử lý |
|------|----------|-------|
| `00` | Thành công | Payment → COMPLETED |
| `07` | Nghi ngờ gian lận | Payment → FAILED, flag review |
| `09` | Chưa đăng ký InternetBanking | Payment → FAILED |
| `11` | Hết hạn chờ | Payment → EXPIRED |
| `24` | Khách huỷ | Payment → FAILED |
| `51` | Không đủ số dư | Payment → FAILED |
| `75` | Ngân hàng bảo trì | Retry sau |

---

## 8.4 MoMo Provider (Optional)

MoMo khác VNPay: dùng **HMAC-SHA256** (không phải SHA512), concat **cụ thể từng field theo thứ tự quy định** (không sort alphabetical), amount **không nhân 100**, IPN gửi **POST JSON** (không phải GET query params).

**File**: `backend/src/modules/payment/providers/momo.provider.ts` — tạo khi cần, implement cùng `IPaymentProvider` interface. Signature pattern:

```typescript
const rawSignature =
  `accessKey=${accessKey}&amount=${amount}&extraData=${extraData}` +
  `&ipnUrl=${ipnUrl}&orderId=${orderId}&orderInfo=${orderInfo}` +
  `&partnerCode=${partnerCode}&redirectUrl=${redirectUrl}` +
  `&requestId=${requestId}&requestType=payWithMethod`;
const signature = crypto.createHmac('sha256', secretKey).update(rawSignature).digest('hex');
```

---

## 8.5 Payment Service

### 8.5.1 Implementation

**File**: `backend/src/modules/payment/payment.service.ts`

```typescript
import {
  Injectable, Logger, NotFoundException,
  BadRequestException, UnprocessableEntityException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Decimal } from '@prisma/client/runtime/library';
import { PrismaService } from '@core/database/prisma.service';
import { PaymentProviderFactory } from './providers/payment-provider.factory';
import { CreatePaymentDto } from './dto/create-payment.dto';

const PaymentStatus = { PENDING: 'PENDING', COMPLETED: 'COMPLETED', FAILED: 'FAILED', EXPIRED: 'EXPIRED', REFUNDED: 'REFUNDED' } as const;
const TxnType = { CHARGE: 'CHARGE', REFUND: 'REFUND', WEBHOOK: 'WEBHOOK' } as const;
const TxnStatus = { SUCCESS: 'SUCCESS', FAILED: 'FAILED' } as const;
const Events = { CONFIRMED: 'payment.confirmed', FAILED: 'payment.failed', EXPIRED: 'payment.expired', REFUNDED: 'payment.refunded' } as const;

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);
  private readonly PAYMENT_TIMEOUT_MS = 15 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly providerFactory: PaymentProviderFactory,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  /**
   * Create payment: validate orders → calc total → check idempotent → create record → get URL.
   */
  async createPayment(dto: CreatePaymentDto, userId: string, clientIp: string) {
    const { groupId, provider, returnUrl, locale } = dto;

    const orders = await this.prisma.order.findMany({ where: { groupId, userId } });
    if (!orders.length) throw new NotFoundException(`No orders for groupId="${groupId}"`);

    const nonPending = orders.filter((o) => o.status !== 'PENDING');
    if (nonPending.length) throw new BadRequestException(`${nonPending.length} orders not PENDING`);

    const totalAmount = orders.reduce((sum, o) => sum.add(o.totalPrice), new Decimal(0));

    // Idempotency: return existing PENDING payment URL instead of creating new
    const existing = await this.prisma.payment.findFirst({ where: { groupId, status: PaymentStatus.PENDING } });
    if (existing) {
      const p = this.providerFactory.getProvider(existing.provider);
      const r = await p.createPayment({
        paymentId: existing.id, amount: existing.amount, currencyCode: existing.currencyCode,
        orderDescription: this.buildDescription(orders), clientIpAddress: clientIp, returnUrl, locale,
      });
      return { paymentId: existing.id, paymentUrl: r.paymentUrl, amount: existing.amount, provider: existing.provider, expiredAt: existing.expiredAt };
    }

    const payment = await this.prisma.payment.create({
      data: { groupId, userId, amount: totalAmount, currencyCode: orders[0].currencyCode,
        provider: provider.toUpperCase(), status: PaymentStatus.PENDING,
        expiredAt: new Date(Date.now() + this.PAYMENT_TIMEOUT_MS) },
    });

    const paymentProvider = this.providerFactory.getProvider(provider);
    const result = await paymentProvider.createPayment({
      paymentId: payment.id, amount: totalAmount, currencyCode: payment.currencyCode,
      orderDescription: this.buildDescription(orders), clientIpAddress: clientIp, returnUrl, locale,
    });

    await this.prisma.paymentTransaction.create({
      data: { paymentId: payment.id, type: TxnType.CHARGE, amount: totalAmount,
        rawRequest: { provider, groupId, returnUrl },
        rawResponse: { paymentUrl: result.paymentUrl, providerTxnId: result.providerTxnId },
        status: TxnStatus.SUCCESS },
    });

    if (result.providerTxnId) {
      await this.prisma.payment.update({ where: { id: payment.id }, data: { providerTxnId: result.providerTxnId } });
    }

    return { paymentId: payment.id, paymentUrl: result.paymentUrl, amount: totalAmount, provider: payment.provider, expiredAt: payment.expiredAt };
  }

  /**
   * Handle webhook: verify HMAC → find payment → check idempotent → update atomically → emit event.
   */
  async handleWebhook(providerName: string, payload: Record<string, string>): Promise<{ rspCode: string; message: string }> {
    const provider = this.providerFactory.getProvider(providerName);
    const v = provider.verifyWebhook(payload);

    if (!v.isValid) {
      this.logger.error(`Invalid webhook signature from ${providerName}, paymentId=${v.paymentId}`);
      return { rspCode: '97', message: 'Invalid signature' };
    }

    const payment = await this.prisma.payment.findUnique({ where: { id: v.paymentId } });
    if (!payment) return { rspCode: '01', message: 'Payment not found' };

    // Idempotency guard: only process PENDING payments
    if (payment.status !== PaymentStatus.PENDING) {
      return { rspCode: '00', message: 'Already processed' };
    }

    // Amount match check (prevent tampering)
    if (!v.amount.equals(payment.amount)) {
      this.logger.error(`Amount mismatch: expected=${payment.amount}, got=${v.amount}`);
      return { rspCode: '04', message: 'Amount mismatch' };
    }

    const newStatus = v.isSuccess ? PaymentStatus.COMPLETED : PaymentStatus.FAILED;

    await this.prisma.$transaction(async (tx) => {
      await tx.paymentTransaction.create({
        data: { paymentId: payment.id, type: TxnType.WEBHOOK, amount: v.amount,
          providerRef: v.providerTxnId, rawRequest: v.rawData,
          rawResponse: { processedAt: new Date().toISOString() },
          status: v.isSuccess ? TxnStatus.SUCCESS : TxnStatus.FAILED },
      });
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: newStatus, providerTxnId: v.providerTxnId || undefined,
          paidAt: v.isSuccess ? new Date() : undefined },
      });
    });

    // Emit OUTSIDE transaction — event handler failure won't rollback payment update
    const eventName = v.isSuccess ? Events.CONFIRMED : Events.FAILED;
    this.eventEmitter.emit(eventName, {
      paymentId: payment.id, groupId: payment.groupId, userId: payment.userId,
      amount: payment.amount, provider: providerName, providerTxnId: v.providerTxnId,
      responseCode: v.responseCode, occurredAt: new Date(),
    });

    return { rspCode: '00', message: 'Success' };
  }

  /**
   * Refund a COMPLETED payment. Supports partial refund.
   */
  async refund(paymentId: string, amount: Decimal, reason: string, clientIp: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new NotFoundException(`Payment not found: ${paymentId}`);
    if (payment.status !== PaymentStatus.COMPLETED) throw new BadRequestException(`Cannot refund ${payment.status} payment`);
    if (amount.greaterThan(payment.amount)) throw new BadRequestException(`Refund exceeds payment amount`);
    if (!payment.providerTxnId) throw new UnprocessableEntityException(`No provider txn ID`);

    const provider = this.providerFactory.getProvider(payment.provider);
    const result = await provider.refund({ paymentId: payment.id, providerTxnId: payment.providerTxnId, amount, reason, clientIpAddress: clientIp });

    await this.prisma.$transaction(async (tx) => {
      await tx.paymentTransaction.create({
        data: { paymentId: payment.id, type: TxnType.REFUND, amount, providerRef: result.providerRefundId,
          rawRequest: { reason, amount: amount.toString() }, rawResponse: result.rawResponse,
          status: result.success ? TxnStatus.SUCCESS : TxnStatus.FAILED },
      });
      if (result.success) {
        await tx.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.REFUNDED } });
      }
    });

    if (result.success) {
      this.eventEmitter.emit(Events.REFUNDED, { paymentId: payment.id, groupId: payment.groupId, userId: payment.userId, amount, reason, occurredAt: new Date() });
    }
    return { success: result.success, refundId: result.providerRefundId, errorMessage: result.errorMessage };
  }

  async getPayment(paymentId: string, userId: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId }, include: { transactions: { orderBy: { createdAt: 'desc' } } } });
    if (!payment || payment.userId !== userId) throw new NotFoundException(`Payment not found`);
    return payment;
  }

  /**
   * Cron job helper: expire PENDING payments past expiredAt.
   */
  async expireStalePayments(): Promise<number> {
    const stale = await this.prisma.payment.findMany({ where: { status: PaymentStatus.PENDING, expiredAt: { lt: new Date() } } });
    if (!stale.length) return 0;

    await this.prisma.payment.updateMany({
      where: { id: { in: stale.map((p) => p.id) }, status: PaymentStatus.PENDING },
      data: { status: PaymentStatus.EXPIRED },
    });

    for (const p of stale) {
      this.eventEmitter.emit(Events.EXPIRED, { paymentId: p.id, groupId: p.groupId, userId: p.userId, amount: p.amount, occurredAt: new Date() });
    }
    return stale.length;
  }

  private buildDescription(orders: Array<{ orderNumber: string }>): string {
    if (orders.length === 1) return `Thanh toan don hang ${orders[0].orderNumber}`;
    return `Thanh toan ${orders.length} don hang: ${orders.map((o) => o.orderNumber).join(', ')}`;
  }
}
```

### 8.5.2 Tại sao emit event NGOÀI transaction?

Event handler có thể fail hoặc chậm (gửi email, update nhiều orders). Nếu nằm trong transaction, failure sẽ rollback payment update → webhook phải retry. Nhược điểm: crash giữa commit và emit → ghost state. Giải pháp lý tưởng: **Outbox Pattern** — INSERT event vào bảng OutboxEvent **trong cùng transaction**, poller riêng publish lên queue.

---

## 8.6 Webhook Controller

**File**: `backend/src/modules/payment/payment.controller.ts`

```typescript
import { Controller, Post, Get, Query, Body, Req, Param, HttpCode, HttpStatus, Logger } from '@nestjs/common';
import { Request } from 'express';
import { Public } from '@common/decorators/public.decorator';
import { PaymentService } from './payment.service';
import { CreatePaymentDto } from './dto/create-payment.dto';

@Controller()
export class PaymentController {
  private readonly logger = new Logger(PaymentController.name);
  constructor(private readonly paymentService: PaymentService) {}

  @Post('payments')
  async createPayment(@Body() dto: CreatePaymentDto, @Req() req: Request) {
    const userId = req['user']?.sub;
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';
    return this.paymentService.createPayment(dto, userId, clientIp);
  }

  @Get('payments/:id')
  async getPayment(@Param('id') id: string, @Req() req: Request) {
    return this.paymentService.getPayment(id, req['user']?.sub);
  }

  /**
   * VNPay IPN — @Public() vì webhook server-to-server, không có JWT.
   * Auth bằng HMAC signature thay vì JWT.
   * VNPay gửi GET với data trong query params (legacy design).
   */
  @Public()
  @Get('webhooks/vnpay/ipn')
  @HttpCode(HttpStatus.OK)
  async handleVNPayIPN(@Query() query: Record<string, string>) {
    this.logger.log(`VNPay IPN: TxnRef=${query['vnp_TxnRef']}, Code=${query['vnp_ResponseCode']}`);
    const result = await this.paymentService.handleWebhook('VNPAY', query);
    return { RspCode: result.rspCode, Message: result.message }; // VNPay exact format
  }

  /** VNPay return URL — CHỈ HIỂN THỊ, KHÔNG xử lý business logic */
  @Public()
  @Get('webhooks/vnpay/return')
  @HttpCode(HttpStatus.OK)
  async handleVNPayReturn(@Query() query: Record<string, string>) {
    return { success: query['vnp_ResponseCode'] === '00', paymentId: query['vnp_TxnRef'] };
  }

  /** MoMo IPN — POST JSON body, respond 204 No Content */
  @Public()
  @Post('webhooks/momo/ipn')
  @HttpCode(HttpStatus.NO_CONTENT)
  async handleMoMoIPN(@Body() body: Record<string, string>) {
    await this.paymentService.handleWebhook('MOMO', body);
  }
}
```

### Return URL vs IPN URL

| | Return URL | IPN URL |
|--|-----------|---------|
| **Ai gọi** | Browser (redirect) | VNPay server (server-to-server) |
| **Tin cậy** | THẤP — user có thể đóng browser | CAO — VNPay retry nếu fail |
| **Xử lý** | Chỉ HIỂN THỊ kết quả | XỬ LÝ business logic |

**Quy tắc vàng**: KHÔNG BAO GIỜ xử lý business logic tại return URL.

---

## 8.7 Payment Timeout & Expiry

**File**: `backend/src/modules/payment/payment-timeout.service.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PaymentService } from './payment.service';

@Injectable()
export class PaymentTimeoutService {
  private readonly logger = new Logger(PaymentTimeoutService.name);
  private isRunning = false;

  constructor(private readonly paymentService: PaymentService) {}

  /**
   * Every minute: find PENDING payments past expiredAt → mark EXPIRED → emit event.
   * isRunning flag prevents overlap. Multi-instance: use Redis distributed lock.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async handleExpiredPayments() {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      const count = await this.paymentService.expireStalePayments();
      if (count > 0) this.logger.log(`Expired ${count} payments`);
    } catch (error) {
      this.logger.error('Payment timeout job failed', error);
    } finally {
      this.isRunning = false;
    }
  }
}
```

**Distributed lock** cho multi-instance (Kubernetes): dùng `redis.set(LOCK_KEY, pid, 'EX', 55, 'NX')`. TTL 55 giây < cron interval 60 giây — nếu instance crash, lock tự expire trước lần chạy tiếp.

---

## 8.8 Environment Configuration

Thêm vào `backend/.env`:

```bash
VNPAY_TMN_CODE=XXXXXXXX
VNPAY_HASH_SECRET=your_vnpay_hash_secret
VNPAY_BASE_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html
VNPAY_API_URL=https://sandbox.vnpayment.vn/merchant_webapi/api/transaction
VNPAY_IPN_URL=https://your-domain.com/webhooks/vnpay/ipn
VNPAY_RETURN_URL=https://your-frontend.com/payment/result
```

**File**: `backend/src/config/env.validation.ts` — thêm:

```typescript
VNPAY_TMN_CODE: Joi.string().required(),
VNPAY_HASH_SECRET: Joi.string().required(),
VNPAY_BASE_URL: Joi.string().uri().required(),
VNPAY_API_URL: Joi.string().uri().required(),
VNPAY_IPN_URL: Joi.string().uri().required(),
VNPAY_RETURN_URL: Joi.string().uri().required(),
// MoMo — optional, chỉ required khi enable MoMo
MOMO_PARTNER_CODE: Joi.string().optional(),
MOMO_ACCESS_KEY: Joi.string().optional(),
MOMO_SECRET_KEY: Joi.string().optional(),
MOMO_ENDPOINT: Joi.string().uri().optional(),
MOMO_IPN_URL: Joi.string().uri().optional(),
```

VNPay `.required()` vì là provider chính. MoMo `.optional()` để developer không cần MoMo sandbox account ngay.

---

## 8.9 DTOs & Validation

**File**: `backend/src/modules/payment/dto/create-payment.dto.ts`

```typescript
import { IsNotEmpty, IsString, IsIn, IsOptional, IsUrl } from 'class-validator';

export class CreatePaymentDto {
  @IsString() @IsNotEmpty()
  groupId: string;

  @IsString() @IsIn(['VNPAY', 'MOMO'])
  provider: string;

  @IsUrl({ require_tld: false }) @IsNotEmpty() // require_tld: false cho localhost dev
  returnUrl: string;

  @IsString() @IsOptional() @IsIn(['vn', 'en'])
  locale?: string;
}
```

**File**: `backend/src/modules/payment/dto/refund-payment.dto.ts`

```typescript
import { IsNotEmpty, IsString, IsNumber, Min, MaxLength } from 'class-validator';

export class RefundPaymentDto {
  @IsNumber() @Min(1)
  amount: number;

  @IsString() @IsNotEmpty() @MaxLength(500)
  reason: string;
}
```

---

## 8.10 Module Wiring & Integration

**File**: `backend/src/modules/payment/payment.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { PaymentController } from './payment.controller';
import { PaymentService } from './payment.service';
import { PaymentTimeoutService } from './payment-timeout.service';
import { PaymentProviderFactory } from './providers/payment-provider.factory';
import { VNPayProvider } from './providers/vnpay.provider';

@Module({
  imports: [ScheduleModule.forRoot()],
  controllers: [PaymentController],
  providers: [PaymentService, PaymentTimeoutService, PaymentProviderFactory, VNPayProvider],
  exports: [PaymentService],
})
export class PaymentModule {}
```

Thêm `PaymentModule` vào `backend/src/app.module.ts` imports.

### Event Listener — Order side

**File**: `backend/src/modules/order/listeners/payment-event.listener.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from '@core/database/prisma.service';

@Injectable()
export class PaymentEventListener {
  private readonly logger = new Logger(PaymentEventListener.name);
  constructor(private readonly prisma: PrismaService) {}

  @OnEvent('payment.confirmed')
  async handleConfirmed(event: { groupId: string; userId: string }) {
    const result = await this.prisma.order.updateMany({
      where: { groupId: event.groupId, userId: event.userId, status: 'PENDING' },
      data: { status: 'PAID' },
    });
    this.logger.log(`Updated ${result.count} orders to PAID for groupId=${event.groupId}`);
  }

  @OnEvent('payment.failed')
  async handleFailed(event: { groupId: string; userId: string }) {
    await this.prisma.order.updateMany({
      where: { groupId: event.groupId, userId: event.userId, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    // TODO: emit inventory.release event to restore stock
  }

  @OnEvent('payment.expired')
  async handleExpired(event: { groupId: string; userId: string }) {
    await this.prisma.order.updateMany({
      where: { groupId: event.groupId, userId: event.userId, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    // TODO: emit inventory.release event to restore stock
  }
}
```

---

## Danh sách file & Thứ tự triển khai

### File MỚI

| # | File | Mô tả |
|---|------|-------|
| 1 | `backend/prisma/models/payment.prisma` | Payment + PaymentTransaction models |
| 2 | `backend/src/modules/payment/providers/payment-provider.interface.ts` | IPaymentProvider interface |
| 3 | `backend/src/modules/payment/providers/vnpay.provider.ts` | VNPay HMAC-SHA512 implementation |
| 4 | `backend/src/modules/payment/providers/payment-provider.factory.ts` | Provider factory |
| 5 | `backend/src/modules/payment/providers/momo.provider.ts` | MoMo implementation (optional) |
| 6 | `backend/src/modules/payment/dto/create-payment.dto.ts` | Create payment DTO |
| 7 | `backend/src/modules/payment/dto/refund-payment.dto.ts` | Refund DTO |
| 8 | `backend/src/modules/payment/payment.service.ts` | Core business logic |
| 9 | `backend/src/modules/payment/payment.controller.ts` | User API + Webhook endpoints |
| 10 | `backend/src/modules/payment/payment-timeout.service.ts` | Cron job expire stale payments |
| 11 | `backend/src/modules/payment/payment.module.ts` | Module wiring |
| 12 | `backend/src/modules/order/listeners/payment-event.listener.ts` | Order reactions to payment events |

### File CẦN SỬA

| # | File | Thay đổi |
|---|------|----------|
| 1 | `backend/src/app.module.ts` | Thêm `PaymentModule` vào imports |
| 2 | `backend/src/config/env.validation.ts` | Thêm VNPay + MoMo env vars |
| 3 | `backend/.env` | Thêm VNPay credentials |

### Thứ tự

```
1. payment.prisma → prisma generate → prisma db push
2. payment-provider.interface.ts (không dependency)
3. vnpay.provider.ts + payment-provider.factory.ts
4. DTOs + env.validation.ts + .env
5. payment.service.ts (phụ thuộc 1-4)
6. payment.controller.ts + payment-timeout.service.ts
7. payment.module.ts → app.module.ts
8. payment-event.listener.ts (phụ thuộc Order module)
9. Testing
```

---

## Pitfalls & Gotchas

### 1. VNPay Amount nhân 100

```typescript
// ❌ 100,000 VND → VNPay hiểu 1,000 VND
const vnpAmount = amount.toNumber();
// ✅ 100,000 VND → vnp_Amount = 10,000,000
const vnpAmount = amount.mul(100).toNumber();
```

VNPay dùng đơn vị nhỏ nhất (tương tự Stripe cents). Sai → seller mất tiền, phải refund thủ công.

### 2. Webhook không idempotent

VNPay/MoMo retry webhook khi timeout. Không check `payment.status !== PENDING` → emit event 2 lần → double update orders, gửi 2 email xác nhận.

### 3. Tin webhook không verify HMAC

Attacker forge webhook giả → confirm payment mà không thực sự trả tiền → mất hàng miễn phí. **LUÔN** verify HMAC signature TRƯỚC mọi xử lý.

### 4. Không timeout PENDING payments

Orders + inventory bị lock vĩnh viễn. Dashboard seller toàn đơn "chờ thanh toán". Giải pháp: `expiredAt` + cron job mỗi phút.

### 5. Xử lý logic ở Return URL

User đóng browser trước redirect → payment PENDING mãi dù VNPay đã charge thành công. Luôn xử lý logic tại **IPN webhook** (server-to-server, VNPay retry).

### 6. Race condition IPN vs Return URL

IPN đang xử lý (mất 2s) → redirect đã xong → frontend query → PENDING → hiển thị sai. Giải pháp: frontend poll `GET /payments/:id` mỗi 2 giây trong 30 giây.

### 7. Timezone VNPay

Server UTC, VNPay expect Vietnam time (UTC+7). `formatDate()` phải convert timezone: `new Date(date.toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }))`.

---

## Interview HOT Questions

### Q1: Payment webhook idempotency xử lý thế nào?

Idempotency ở **3 lớp**: (1) Status check — chỉ xử lý PENDING, return success cho duplicates. (2) `providerTxnId` @unique — DB constraint reject duplicate. (3) Atomic `$transaction` — WHERE clause chỉ match PENDING. Kết quả: VNPay gọi 5 lần, hệ thống xử lý 1 lần.

### Q2: Tại sao cần Payment Provider abstraction?

(1) **Open/Closed**: Thêm MoMo chỉ cần tạo class mới, không sửa PaymentService. (2) **Testability**: Mock interface thay vì mock HTTP calls. (3) **Runtime flexibility**: Khách chọn provider tại checkout, Factory select implementation.

### Q3: Double-write problem khi update payment + emit event?

DB commit trước, emit sau. Nếu emit fail → payment đúng, thiếu event → reconciliation cron phát hiện COMPLETED payment + PENDING orders → re-emit. Giải pháp tối ưu: **Outbox Pattern** — INSERT event vào DB trong cùng transaction, poller riêng publish lên queue → exactly-once.

### Q4: Tại sao expiredAt lưu DB thay vì tính runtime?

(1) **Index-friendly**: `WHERE status='PENDING' AND expiredAt < now()` dùng composite index. Tính runtime (`createdAt + 15min`) không index được. (2) **Linh hoạt**: Admin extend timeout cho VIP chỉ cần UPDATE expiredAt.

### Q5: VNPay bị down thì sao?

(1) Tạo URL fail → return 503, payment không tạo (fail-fast). (2) Webhook không đến → 15 phút EXPIRED → orders cancelled → khách checkout lại. (3) Refund fail → ghi nhận FAILED trong PaymentTransaction → retry manual hoặc delayed queue.

### Q6: Tại sao dùng EventEmitter thay vì gọi trực tiếp OrderService?

Tránh **circular dependency** (Order cần Payment, Payment cần Order). EventEmitter tạo loose coupling — thêm listener (email, analytics) không sửa PaymentService. Trade-off: khó trace implicit flow, chấp nhận được trong monolith.

---

## Testing Strategy

### Unit Tests — VNPayProvider

```typescript
describe('VNPayProvider', () => {
  it('should multiply amount by 100 for VNPay', async () => {
    const result = await provider.createPayment({
      paymentId: 'test-id', amount: new Decimal(100000),
      currencyCode: 'VND', orderDescription: 'Test', clientIpAddress: '127.0.0.1',
      returnUrl: 'http://localhost:3000/result',
    });
    const url = new URL(result.paymentUrl);
    expect(url.searchParams.get('vnp_Amount')).toBe('10000000');
  });

  it('should return isValid=false for tampered payload', () => {
    const payload = buildValidVNPayPayload();
    payload['vnp_Amount'] = '999'; // Tampered
    expect(provider.verifyWebhook(payload).isValid).toBe(false);
  });

  it('should divide amount by 100 when parsing webhook', () => {
    const payload = buildValidVNPayPayload({ vnp_Amount: '10000000' });
    expect(provider.verifyWebhook(payload).amount.equals(new Decimal(100000))).toBe(true);
  });
});
```

### Unit Tests — PaymentService

```typescript
describe('PaymentService.handleWebhook', () => {
  it('should be idempotent — second call returns success without re-processing', async () => {
    const r1 = await service.handleWebhook('VNPAY', validPayload);
    expect(r1.rspCode).toBe('00');
    const r2 = await service.handleWebhook('VNPAY', validPayload);
    expect(r2.message).toBe('Already processed');
    expect(eventEmitter.emit).toHaveBeenCalledTimes(1); // Only once
  });

  it('should reject mismatched amount', async () => {
    const result = await service.handleWebhook('VNPAY', mismatchedPayload);
    expect(result.rspCode).toBe('04');
  });
});

describe('PaymentService.expireStalePayments', () => {
  it('should expire PENDING past expiredAt, NOT expire COMPLETED', async () => {
    await createPayment({ status: 'PENDING', expiredAt: oneHourAgo });
    await createPayment({ status: 'COMPLETED', expiredAt: oneHourAgo });
    expect(await service.expireStalePayments()).toBe(1);
  });
});
```

### Integration Test — Full Flow

```typescript
it('create → webhook → orders PAID', async () => {
  const groupId = 'test-group';
  await createTestOrders(groupId, 2); // 2 orders, 500,000 VND total

  const { body: payment } = await request(app)
    .post('/payments')
    .set('Authorization', `Bearer ${token}`)
    .send({ groupId, provider: 'VNPAY', returnUrl: 'http://localhost/result' })
    .expect(201);

  const ipn = buildVNPayIPN(payment.paymentId, 50000000, '00');
  await request(app).get('/webhooks/vnpay/ipn').query(ipn).expect(200);

  const orders = await prisma.order.findMany({ where: { groupId } });
  expect(orders.every((o) => o.status === 'PAID')).toBe(true);
});
```

### Test VNPay ở local

- **ngrok**: `ngrok http 3001` → copy URL → set `VNPAY_IPN_URL`
- **Mock webhook**: Gọi thẳng IPN endpoint với payload tự tạo (đã sign HMAC)
- **VNPay Sandbox**: Dashboard cho trigger IPN thủ công
