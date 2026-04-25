import { ConflictException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { Cart, CartStatus } from 'src/generated/prisma/client';
import { CART_ERROR_CODE, CART_POLICY } from 'src/shared/constants/cart.constant';

/**
 * Throws if cart is not in a state that allows mutation.
 * Cart in CHECKOUT/CONVERTED/ABANDONED state is locked — payment in progress or finalized.
 */
export function assertCartMutable(cart: Pick<Cart, 'id' | 'status'>): void {
    if (cart.status !== CartStatus.ACTIVE) {
        throw new ConflictException({
            code: CART_ERROR_CODE.CART_LOCKED,
            message: `Cart ${cart.id} is in status ${cart.status} and cannot be modified`,
            cartId: cart.id,
            currentStatus: cart.status,
        });
    }
}

/**
 * Throws if adding one more item would exceed the per-cart item limit.
 * Use BEFORE insert.
 */
export function assertUnderItemLimit(currentItemCount: number): void {
    if (currentItemCount >= CART_POLICY.MAX_ITEMS_PER_CART) {
        throw new BadRequestException({
            code: CART_ERROR_CODE.ITEM_LIMIT_EXCEEDED,
            message: `Cart cannot exceed ${CART_POLICY.MAX_ITEMS_PER_CART} distinct items`,
            limit: CART_POLICY.MAX_ITEMS_PER_CART,
            current: currentItemCount,
        });
    }
}

/**
 * Defensive quantity check — DTO validator already enforces range,
 * but service should not trust caller (e.g., internal callers bypassing pipes).
 */
export function assertQuantityValid(quantity: number): void {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > CART_POLICY.MAX_QUANTITY_PER_ITEM) {
        throw new BadRequestException({
            code: CART_ERROR_CODE.QUANTITY_INVALID,
            message: `Quantity must be an integer in [1, ${CART_POLICY.MAX_QUANTITY_PER_ITEM}]`,
            received: quantity,
        });
    }
}

/**
 * Ensure the cart belongs to the caller.
 * Throws 403 to hide existence (prefer over 404 to avoid enumeration).
 */
export function assertCartOwnership(cart: Pick<Cart, 'userId'>, userId: string): void {
    if (cart.userId !== userId) {
        throw new ForbiddenException({
            code: 'CART_FORBIDDEN',
            message: 'Access denied to this cart',
        });
    }
}
