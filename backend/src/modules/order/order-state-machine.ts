import { BadRequestException } from '@nestjs/common';
import { OrderStatus } from 'src/generated/prisma/client';

// ============================================================================
// OrderStateMachine — pure function transition rules cho Order lifecycle.
//
// Design choices:
//   - Hand-rolled map vs XState v5: 7 states linear flow → pure function thắng
//     về bundle size (0 byte), type safety (compile-time exhaustive), test
//     coverage (trivially 100%), visibility (grep ORDER_TRANSITIONS).
//   - Strict no self-loop: PENDING → PENDING throws. Idempotency là việc của
//     IdempotencyKey module, không phải state machine.
//   - Terminal states (CANCELLED, REFUNDED): empty allowed array.
//     COMPLETED can still move to REFUNDED inside the 7-day refund window.
//     → mọi transition từ terminal đều fail.
//
// Tham khảo: https://martinfowler.com/bliki/StateMachine.html
// ============================================================================

/**
 * Transition map — single source of truth.
 * `as const` để TypeScript suy luận ra union literal types (compile-time exhaustive).
 */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, ReadonlyArray<OrderStatus>>> = {
    [OrderStatus.PENDING]: [OrderStatus.PAID, OrderStatus.CANCELLED],
    [OrderStatus.PAID]: [OrderStatus.PROCESSING, OrderStatus.CANCELLED, OrderStatus.REFUNDED],
    [OrderStatus.PROCESSING]: [OrderStatus.SHIPPED, OrderStatus.CANCELLED],
    [OrderStatus.SHIPPED]: [OrderStatus.DELIVERED],
    [OrderStatus.DELIVERED]: [OrderStatus.COMPLETED, OrderStatus.REFUNDED],
    [OrderStatus.CANCELLED]: [], // terminal
    [OrderStatus.COMPLETED]: [OrderStatus.REFUNDED],
    [OrderStatus.REFUNDED]: [], // terminal
} as const;

/** Set các trạng thái terminal — không thể transition khỏi. */
export const TERMINAL_STATUSES: ReadonlySet<OrderStatus> = new Set([OrderStatus.CANCELLED, OrderStatus.REFUNDED]);

/**
 * Kiểm tra transition (from → to) hợp lệ không.
 * Pure function — không throw, không side effect.
 *
 * @returns true nếu từ `from` cho phép sang `to`. False nếu không.
 */
export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
    return ORDER_TRANSITIONS[from].includes(to);
}

/**
 * Throw `BadRequestException` nếu transition invalid. Dùng trong OrderService.transition()
 * để fail fast trước khi UPDATE DB.
 *
 * @throws BadRequestException với code INVALID_TRANSITION + chi tiết from/to + allowed list
 */
export function assertTransition(from: OrderStatus, to: OrderStatus): void {
    if (canTransition(from, to)) return;

    throw new BadRequestException({
        code: 'INVALID_ORDER_TRANSITION',
        from,
        to,
        allowed: ORDER_TRANSITIONS[from],
        message: isTerminal(from)
            ? `Order ${from} là terminal state — không thể transition sang ${to}`
            : `Không thể chuyển Order từ ${from} → ${to}. Cho phép: [${ORDER_TRANSITIONS[from].join(', ')}]`,
    });
}

/**
 * Kiểm tra status hiện tại có phải terminal không (CANCELLED | COMPLETED | REFUNDED).
 * Dùng cho query filter (vd "list orders chưa kết thúc") + UI conditional render.
 */
export function isTerminal(status: OrderStatus): boolean {
    return TERMINAL_STATUSES.has(status);
}

/**
 * Lấy danh sách trạng thái có thể transition từ `status` hiện tại.
 * Dùng cho frontend hiển thị action buttons (vd PAID order → show "Confirm" + "Cancel").
 */
export function getAllowedTransitions(status: OrderStatus): ReadonlyArray<OrderStatus> {
    return ORDER_TRANSITIONS[status];
}
