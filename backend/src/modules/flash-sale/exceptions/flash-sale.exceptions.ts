import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

// ============================================================================
// FlashSale exceptions — gom lỗi domain-specific để controller layer trả error
// code consistent ra FE. FE map code → user-friendly message.
// ============================================================================

export class CampaignNotFoundException extends NotFoundException {
    constructor(campaignIdOrSlug: string) {
        super({
            code: 'FLASH_SALE_CAMPAIGN_NOT_FOUND',
            campaignIdOrSlug,
            message: `Không tìm thấy chiến dịch ${campaignIdOrSlug}`,
        });
    }
}

export class CampaignNotActiveException extends BadRequestException {
    constructor(currentStatus: string) {
        super({
            code: 'FLASH_SALE_CAMPAIGN_NOT_ACTIVE',
            currentStatus,
            message: `Chiến dịch đang ở trạng thái ${currentStatus}, không thể thực hiện thao tác này`,
        });
    }
}

export class CampaignTimeBoundException extends BadRequestException {
    constructor(reason: 'BEFORE_START' | 'AFTER_END') {
        super({
            code: 'FLASH_SALE_CAMPAIGN_TIME_BOUND',
            reason,
            message: reason === 'BEFORE_START' ? 'Chiến dịch chưa bắt đầu' : 'Chiến dịch đã kết thúc',
        });
    }
}

export class CheckoutTokenMissingException extends BadRequestException {
    constructor() {
        super({
            code: 'FLASH_SALE_CHECKOUT_TOKEN_MISSING',
            message: 'Bạn chưa được gọi vào checkout hoặc thời gian đã hết. Vui lòng quay lại hàng chờ.',
        });
    }
}

export class FlashSaleOutOfStockException extends ConflictException {
    constructor() {
        super({
            code: 'FLASH_SALE_OUT_OF_STOCK',
            message: 'Rất tiếc, sản phẩm đã hết hàng',
        });
    }
}

export class FlashSaleUserLimitException extends ConflictException {
    constructor(maxUserPerSku: number) {
        super({
            code: 'FLASH_SALE_USER_LIMIT_EXCEEDED',
            maxUserPerSku,
            message: `Bạn đã đạt giới hạn mua (tối đa ${maxUserPerSku} sản phẩm/người)`,
        });
    }
}

export class FlashSaleScheduleTooSoonException extends BadRequestException {
    constructor(minLeadMinutes: number) {
        super({
            code: 'FLASH_SALE_SCHEDULE_TOO_SOON',
            minLeadMinutes,
            message: `Phải schedule trước thời điểm bắt đầu ít nhất ${minLeadMinutes} phút`,
        });
    }
}

export class FlashSaleStockInsufficientException extends BadRequestException {
    constructor(skuId: string, requested: number, available: number) {
        super({
            code: 'FLASH_SALE_STOCK_INSUFFICIENT',
            skuId,
            requested,
            available,
            message: `SKU ${skuId} chỉ còn ${available} cho Flash Sale, cần ${requested}`,
        });
    }
}

export class FlashSalePriceInvalidException extends BadRequestException {
    constructor(skuId: string) {
        super({
            code: 'FLASH_SALE_PRICE_INVALID',
            skuId,
            message: `Giá Flash Sale của SKU ${skuId} phải nhỏ hơn giá gốc`,
        });
    }
}
