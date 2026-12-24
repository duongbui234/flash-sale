import { Module, type Provider, type Type } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { HttpModule } from '@nestjs/axios';
import { BullModule } from '@nestjs/bullmq';

import { OrderModule } from '@modules/order/order.module';
import { OutboxModule } from '@modules/outbox/outbox.module';
import { IdempotencyModule } from '@modules/idempotency/idempotency.module';
import { VoucherModule } from '@modules/voucher/voucher.module';
import { AuditModule } from 'src/core/audit/audit.module';

import { PaymentService } from './payment.service';
import { PaymentRepository } from './payment.repository';
import { PaymentConfig } from './payment.config';
import { PaymentExpiryService } from './payment-expiry.service';
import { PaymentMetrics } from './payment.metrics';

import { PaymentController } from './payment.controller';
import { VNPayWebhookController } from './webhooks/vnpay-webhook.controller';
import { MockWebhookController } from './webhooks/mock-webhook.controller';
import { RefundController } from './admin/refund.controller';

import { PAYMENT_PROVIDER } from './providers/payment-provider.token';
import { PaymentProviderRegistry } from './providers/payment-provider.registry';
import type { IPaymentProvider } from './providers/payment-provider.interface';

import { VNPayProvider } from './providers/vnpay/vnpay.provider';
import { VNPayConfig } from './providers/vnpay/vnpay.config';

import { MoMoProvider } from './providers/momo/momo.provider';
import { MoMoConfig } from './providers/momo/momo.config';
import { MoMoSigner } from './providers/momo/momo.signer';
import { MoMoWebhookController } from './webhooks/momo-webhook.controller';

import { MockProvider } from './providers/mock/mock.provider';
import { MOCK_CONFIRM_QUEUE } from './providers/mock/mock.constants';
import { MockConfig } from './providers/mock/mock.config';
import { MockConfirmJobProcessor } from './providers/mock/mock-confirm.processor';

const isProd = process.env.NODE_ENV === 'production';

const mockProviders: Provider[] = isProd ? [] : [MockConfig, MockProvider, MockConfirmJobProcessor];

/**
 * Danh sách cổng cho PaymentProviderRegistry. NestJS không có multi-provider (`multi: true` bị bỏ qua, provider
 * khai sau cùng đè các provider trước cùng token) ⇒ gom mọi cổng bằng một factory. Mock chỉ ngoài production.
 */
const gatewayTokens: Type<IPaymentProvider>[] = isProd
    ? [VNPayProvider, MoMoProvider]
    : [VNPayProvider, MoMoProvider, MockProvider];

const paymentGateways: Provider = {
    provide: PAYMENT_PROVIDER,
    useFactory: (...gateways: IPaymentProvider[]): IPaymentProvider[] => gateways,
    inject: gatewayTokens,
};

const mockImports = isProd ? [] : [BullModule.registerQueue({ name: MOCK_CONFIRM_QUEUE })];

const mockControllers = isProd ? [] : [MockWebhookController];

@Module({
    imports: [
        CqrsModule,
        HttpModule,
        OrderModule,
        OutboxModule,
        IdempotencyModule,
        VoucherModule,
        AuditModule,
        ...mockImports,
    ],
    controllers: [
        PaymentController,
        VNPayWebhookController,
        MoMoWebhookController,
        RefundController,
        ...mockControllers,
    ],
    providers: [
        PaymentService,
        PaymentRepository,
        PaymentConfig,
        PaymentExpiryService,
        PaymentMetrics,
        PaymentProviderRegistry,
        VNPayConfig,
        VNPayProvider,
        MoMoConfig,
        MoMoSigner,
        MoMoProvider,
        ...mockProviders,
        paymentGateways,
    ],
    exports: [PaymentService],
})
export class PaymentModule {}
