import { Body, Controller, HttpCode, HttpStatus, Logger, Post } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';

import { Public } from 'src/common/decorators/public.decorator';
import { SkipResponseTransform } from 'src/common/decorators/skip-response-transform.decorator';
import { CsrfExempt } from 'src/common/csrf/csrf-exempt.decorator';

import { PaymentService } from '../payment.service';

// Mock webhook — chỉ available trong dev/test (NODE_ENV !== 'production')
// Cho phép manual trigger thay vì đợi BullMQ delayed job auto-fire
@Controller('webhooks/mock')
export class MockWebhookController {
    private readonly logger = new Logger(MockWebhookController.name);

    constructor(private readonly paymentService: PaymentService) {}

    @Public()
    @CsrfExempt()
    @SkipResponseTransform()
    @Post('ipn')
    @HttpCode(HttpStatus.OK)
    @ApiExcludeEndpoint()
    async handleIPN(@Body() body: Record<string, string>) {
        if (process.env.NODE_ENV === 'production') {
            return { RspCode: '99', Message: 'Mock disabled in production' };
        }
        this.logger.log(`Mock IPN manual trigger: TxnRef=${body['mock_TxnRef']}`);
        const result = await this.paymentService.handleWebhook('MOCK', body);
        return { RspCode: result.rspCode, Message: result.message };
    }
}
