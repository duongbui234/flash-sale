import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/** Đánh dấu endpoint không cần xác thực JWT — opt-out khỏi JwtAuthGuard global */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
