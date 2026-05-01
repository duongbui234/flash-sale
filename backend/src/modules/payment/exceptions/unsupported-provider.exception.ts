import { BadRequestException } from '@nestjs/common';

export class UnsupportedPaymentProviderException extends BadRequestException {
    constructor(requestedProvider: string, availableProviders: string[]) {
        super({
            code: 'UNSUPPORTED_PROVIDER',
            message: `Provider "${requestedProvider}" không được hỗ trợ. Available: ${availableProviders.join(', ')}`,
            requestedProvider,
            availableProviders,
        });
    }
}
