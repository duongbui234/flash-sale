import { SetMetadata } from '@nestjs/common';

export const SKIP_RESPONSE_TRANSFORM_KEY = 'skipResponseTransform';

// Bypass TransformInterceptor — dùng cho VNPay webhook
// (provider yêu cầu format EXACT { RspCode, Message } không wrap ResponseDto)
export const SkipResponseTransform = () => SetMetadata(SKIP_RESPONSE_TRANSFORM_KEY, true);
