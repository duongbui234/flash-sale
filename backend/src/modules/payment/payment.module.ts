import { Module, type Provider } from '@nestjs/common';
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

const mockProviders: Provider[] = isProd
    ? []
    : [
          MockConfig,
          MockProvider,
          MockConfirmJobProcessor,
          { provide: PAYMENT_PROVIDER, useExisting: MockProvider, multi: true } as Provider,
      ];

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
        { provide: PAYMENT_PROVIDER, useExisting: VNPayProvider, multi: true } as Provider,
        MoMoConfig,
        MoMoSigner,
        MoMoProvider,
        { provide: PAYMENT_PROVIDER, useExisting: MoMoProvider, multi: true } as Provider,
        ...mockProviders,
    ],
    exports: [PaymentService],
})
export class PaymentModule {}
