import { BadRequestException } from '@nestjs/common';
import { FlashSaleCampaignStatus } from 'src/generated/prisma/client';

// ============================================================================
// FlashSaleCampaignStateMachine — pure function transition rules.
//
// Mirror pattern của OrderStateMachine: hand-rolled map, no external lib.
//
// Lifecycle:
//   DRAFT ──schedule()──► SCHEDULED ──prewarm-job──► PRE_WARMING
//      │                                                  │
//      └─cancel()──► CANCELLED ◄──cancel()                │
//                                                         │
//                  ENDED ◄──end-job── ACTIVE ◄──activate-job
//
// CANCELLED chỉ cho phép từ DRAFT/SCHEDULED — đã pre-warm thì stock đã chiếm
// trong Redis, cancel sẽ phức tạp hơn (cần cleanup). Phase 9 không hỗ trợ.
// ENDED là terminal state.
// ============================================================================

export const FLASH_SALE_CAMPAIGN_TRANSITIONS: Readonly<
    Record<FlashSaleCampaignStatus, ReadonlyArray<FlashSaleCampaignStatus>>
> = {
    [FlashSaleCampaignStatus.DRAFT]: [FlashSaleCampaignStatus.SCHEDULED, FlashSaleCampaignStatus.CANCELLED],
    [FlashSaleCampaignStatus.SCHEDULED]: [FlashSaleCampaignStatus.PRE_WARMING, FlashSaleCampaignStatus.CANCELLED],
    [FlashSaleCampaignStatus.PRE_WARMING]: [FlashSaleCampaignStatus.ACTIVE],
    [FlashSaleCampaignStatus.ACTIVE]: [FlashSaleCampaignStatus.ENDED],
    [FlashSaleCampaignStatus.ENDED]: [], // terminal
    [FlashSaleCampaignStatus.CANCELLED]: [], // terminal
} as const;

export const FLASH_SALE_TERMINAL_STATUSES: ReadonlySet<FlashSaleCampaignStatus> = new Set([
    FlashSaleCampaignStatus.ENDED,
    FlashSaleCampaignStatus.CANCELLED,
]);

/**
 * Pure check — true nếu transition (from → to) hợp lệ.
 */
export function canTransitionFlashSaleCampaign(from: FlashSaleCampaignStatus, to: FlashSaleCampaignStatus): boolean {
    return FLASH_SALE_CAMPAIGN_TRANSITIONS[from].includes(to);
}

/**
 * Throw BadRequest nếu invalid — fail fast trước khi UPDATE DB.
 */
export function assertFlashSaleCampaignTransition(from: FlashSaleCampaignStatus, to: FlashSaleCampaignStatus): void {
    if (canTransitionFlashSaleCampaign(from, to)) return;

    throw new BadRequestException({
        code: 'INVALID_FLASH_SALE_CAMPAIGN_TRANSITION',
        from,
        to,
        allowed: FLASH_SALE_CAMPAIGN_TRANSITIONS[from],
        message: isFlashSaleCampaignTerminal(from)
            ? `Campaign ${from} là terminal state — không thể transition sang ${to}`
            : `Không thể chuyển campaign từ ${from} → ${to}. Cho phép: [${FLASH_SALE_CAMPAIGN_TRANSITIONS[from].join(', ')}]`,
    });
}

/**
 * Check campaign có ở terminal state không (ENDED hoặc CANCELLED).
 *
 * Dùng cho query filter ("list campaign chưa kết thúc") + UI conditional render
 * (vd ẩn nút Cancel khi đã ENDED).
 *
 * @param status - FlashSaleCampaignStatus
 * @returns true nếu ENDED hoặc CANCELLED
 */
export function isFlashSaleCampaignTerminal(status: FlashSaleCampaignStatus): boolean {
    return FLASH_SALE_TERMINAL_STATUSES.has(status);
}

/**
 * Lấy danh sách status có thể transition tới từ `status` hiện tại.
 *
 * Dùng cho FE render action buttons (vd DRAFT → hiện nút "Schedule" + "Cancel",
 * SCHEDULED → chỉ hiện "Cancel").
 *
 * @param status - Status hiện tại
 * @returns ReadonlyArray các status được phép, rỗng nếu terminal
 */
export function getAllowedFlashSaleTransitions(
    status: FlashSaleCampaignStatus,
): ReadonlyArray<FlashSaleCampaignStatus> {
    return FLASH_SALE_CAMPAIGN_TRANSITIONS[status];
}
