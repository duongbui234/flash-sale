import { Controller, Get, HttpCode, HttpStatus, Logger, Query, ValidationPipe } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Public } from 'src/common/decorators/public.decorator';
import { RateLimit } from 'src/common/decorators/rate-limit.decorator';
import { SkipResponseTransform } from 'src/common/decorators/skip-response-transform.decorator';

import { PaymentService } from '../payment.service';

@ApiTags('Webhook')
@Controller('webhooks/vnpay')
export class VNPayWebhookController {
    private readonly logger = new Logger(VNPayWebhookController.name);

    constructor(private readonly paymentService: PaymentService) {}

    // VNPay IPN — server-to-server callback. Format response EXACT theo VNPay spec
    @Public()
    @SkipResponseTransform()
    @Get('ipn')
    @HttpCode(HttpStatus.OK)
    @RateLimit({ max: 100, windowMs: 1_000 })
    @ApiExcludeEndpoint()
    async handleIPN(
        @Query(
            new ValidationPipe({
                whitelist: false,
                forbidNonWhitelisted: false,
                transform: false,
            }),
        )
        query: Record<string, string>,
    ) {
        this.logger.log(`VNPay IPN: TxnRef=${query['vnp_TxnRef']} Code=${query['vnp_ResponseCode']}`);

        try {
            const result = await this.paymentService.handleWebhook('VNPAY', query);
            return { RspCode: result.rspCode, Message: result.message };
        } catch (error) {
            const err = error as Error;
            this.logger.error('IPN handler crashed', err.stack);
            return { RspCode: '99', Message: 'Internal error' };
        }
    }

    // VNPay return URL — browser redirect, KHÔNG xử lý logic
    @Public()
    @SkipResponseTransform()
    @Get('return')
    @HttpCode(HttpStatus.OK)
    @RateLimit({ max: 30, windowMs: 1_000 })
    @ApiOperation({ summary: 'VNPay return URL — display only' })
    handleReturn(
        @Query(
            new ValidationPipe({
                whitelist: false,
                forbidNonWhitelisted: false,
                transform: false,
            }),
        )
        query: Record<string, string>,
    ) {
        return {
            success: query['vnp_ResponseCode'] === '00' && query['vnp_TransactionStatus'] === '00',
            paymentId: query['vnp_TxnRef'],
            providerTxnId: query['vnp_TransactionNo'],
            responseCode: query['vnp_ResponseCode'],
        };
    }
}
