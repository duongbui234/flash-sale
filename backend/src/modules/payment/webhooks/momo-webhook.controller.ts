import { Body, Controller, HttpCode, HttpStatus, Logger, Post } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { PaymentProvider } from 'src/generated/prisma/client';

import { Public } from 'src/common/decorators/public.decorator';
import { RateLimit } from 'src/common/decorators/rate-limit.decorator';
import { SkipResponseTransform } from 'src/common/decorators/skip-response-transform.decorator';
import { CsrfExempt } from 'src/common/csrf/csrf-exempt.decorator';

import { PaymentService } from '../payment.service';
import type { MoMoIpnPayload } from '../providers/momo/momo.types';

// MoMo IPN — server-to-server callback. Spec yêu cầu HTTP 204 No Content để ACK,
// nếu trả 200/4xx/5xx MoMo sẽ retry (tối đa 3 lần). Không trả body.
@ApiTags('Webhook')
@Controller('webhooks/momo')
export class MoMoWebhookController {
    private readonly logger = new Logger(MoMoWebhookController.name);

    constructor(private readonly paymentService: PaymentService) {}

    @Public()
    @CsrfExempt()
    @SkipResponseTransform()
    @Post('ipn')
    @HttpCode(HttpStatus.NO_CONTENT) // 204 — MoMo ACK signal
    @RateLimit({ max: 100, windowMs: 1_000 })
    @ApiExcludeEndpoint()
    async handleIpn(@Body() body: MoMoIpnPayload): Promise<void> {
        this.logger.log(`MoMo IPN: orderId=${body.orderId} resultCode=${body.resultCode} transId=${body.transId}`);

        // Convert mọi field về string vì IPaymentProvider.verifyWebhook nhận Record<string, string>.
        // Null guard: MoMo có thể gửi null cho field optional → convert thành ''.
        // Convert primitive (string|number|boolean) → string. MoMo IPN payload
        // không có field object/array, chỉ có primitive — nên cast type-safe.
        const stringPayload: Record<string, string> = Object.fromEntries(
            Object.entries(body as Record<string, string | number | boolean | null | undefined>).map(([k, v]) => [
                k,
                v == null ? '' : typeof v === 'string' ? v : String(v),
            ]),
        );

        // Service đã handle hầu hết case qua return WEBHOOK_RESPONSE.* (no throw).
        // Nếu service throw (500 thật) → NestJS exception filter trả 5xx → MoMo retry (OK).
        // Signature sai sẽ KHÔNG throw — service return INVALID_SIGNATURE và controller vẫn 204.
        await this.paymentService.handleWebhook(PaymentProvider.MOMO, stringPayload);
    }
}
