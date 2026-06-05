import { describe, it, expect } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import { OrderStatus } from 'src/generated/prisma/client';
import {
    ORDER_TRANSITIONS,
    TERMINAL_STATUSES,
    canTransition,
    assertTransition,
    isTerminal,
    getAllowedTransitions,
} from './order-state-machine';
import { OrderPlacedEvent } from './events/order-placed.event';
import { ORDERS_EVENTS_EXCHANGE, ORDERS_DLX_EXCHANGE, ORDER_ROUTING_KEYS } from './constants/order-events';

describe('OrderStateMachine', () => {
    // ─── ORDER_TRANSITIONS ───────────────────────────────────────────────────

    describe('ORDER_TRANSITIONS', () => {
        it('PENDING allows PAID and CANCELLED', () => {
            expect(ORDER_TRANSITIONS[OrderStatus.PENDING]).toContain(OrderStatus.PAID);
            expect(ORDER_TRANSITIONS[OrderStatus.PENDING]).toContain(OrderStatus.CANCELLED);
        });

        it('PAID allows PROCESSING, CANCELLED, REFUNDED', () => {
            expect(ORDER_TRANSITIONS[OrderStatus.PAID]).toContain(OrderStatus.PROCESSING);
            expect(ORDER_TRANSITIONS[OrderStatus.PAID]).toContain(OrderStatus.CANCELLED);
            expect(ORDER_TRANSITIONS[OrderStatus.PAID]).toContain(OrderStatus.REFUNDED);
        });

        it('PROCESSING allows SHIPPED and CANCELLED', () => {
            expect(ORDER_TRANSITIONS[OrderStatus.PROCESSING]).toContain(OrderStatus.SHIPPED);
            expect(ORDER_TRANSITIONS[OrderStatus.PROCESSING]).toContain(OrderStatus.CANCELLED);
        });

        it('SHIPPED allows only DELIVERED', () => {
            expect(ORDER_TRANSITIONS[OrderStatus.SHIPPED]).toEqual([OrderStatus.DELIVERED]);
        });

        it('DELIVERED allows COMPLETED and REFUNDED', () => {
            expect(ORDER_TRANSITIONS[OrderStatus.DELIVERED]).toContain(OrderStatus.COMPLETED);
            expect(ORDER_TRANSITIONS[OrderStatus.DELIVERED]).toContain(OrderStatus.REFUNDED);
        });

        it('COMPLETED allows only REFUNDED', () => {
            expect(ORDER_TRANSITIONS[OrderStatus.COMPLETED]).toEqual([OrderStatus.REFUNDED]);
        });

        it('CANCELLED is empty (terminal)', () => {
            expect(ORDER_TRANSITIONS[OrderStatus.CANCELLED]).toEqual([]);
        });

        it('REFUNDED is empty (terminal)', () => {
            expect(ORDER_TRANSITIONS[OrderStatus.REFUNDED]).toEqual([]);
        });
    });

    // ─── TERMINAL_STATUSES ───────────────────────────────────────────────────

    describe('TERMINAL_STATUSES', () => {
        it('contains CANCELLED and REFUNDED', () => {
            expect(TERMINAL_STATUSES.has(OrderStatus.CANCELLED)).toBe(true);
            expect(TERMINAL_STATUSES.has(OrderStatus.REFUNDED)).toBe(true);
        });

        it('does NOT contain PENDING, PAID, PROCESSING, SHIPPED, DELIVERED, COMPLETED', () => {
            const nonTerminals = [
                OrderStatus.PENDING,
                OrderStatus.PAID,
                OrderStatus.PROCESSING,
                OrderStatus.SHIPPED,
                OrderStatus.DELIVERED,
                OrderStatus.COMPLETED,
            ];
            for (const s of nonTerminals) {
                expect(TERMINAL_STATUSES.has(s)).toBe(false);
            }
        });
    });

    // ─── canTransition ───────────────────────────────────────────────────────

    describe('canTransition', () => {
        it('returns true for PENDING → PAID', () => {
            expect(canTransition(OrderStatus.PENDING, OrderStatus.PAID)).toBe(true);
        });

        it('returns true for PENDING → CANCELLED', () => {
            expect(canTransition(OrderStatus.PENDING, OrderStatus.CANCELLED)).toBe(true);
        });

        it('returns true for PAID → PROCESSING', () => {
            expect(canTransition(OrderStatus.PAID, OrderStatus.PROCESSING)).toBe(true);
        });

        it('returns true for PAID → CANCELLED', () => {
            expect(canTransition(OrderStatus.PAID, OrderStatus.CANCELLED)).toBe(true);
        });

        it('returns true for PAID → REFUNDED', () => {
            expect(canTransition(OrderStatus.PAID, OrderStatus.REFUNDED)).toBe(true);
        });

        it('returns true for PROCESSING → SHIPPED', () => {
            expect(canTransition(OrderStatus.PROCESSING, OrderStatus.SHIPPED)).toBe(true);
        });

        it('returns true for PROCESSING → CANCELLED', () => {
            expect(canTransition(OrderStatus.PROCESSING, OrderStatus.CANCELLED)).toBe(true);
        });

        it('returns true for SHIPPED → DELIVERED', () => {
            expect(canTransition(OrderStatus.SHIPPED, OrderStatus.DELIVERED)).toBe(true);
        });

        it('returns true for DELIVERED → COMPLETED', () => {
            expect(canTransition(OrderStatus.DELIVERED, OrderStatus.COMPLETED)).toBe(true);
        });

        it('returns true for DELIVERED → REFUNDED', () => {
            expect(canTransition(OrderStatus.DELIVERED, OrderStatus.REFUNDED)).toBe(true);
        });

        it('returns true for COMPLETED → REFUNDED', () => {
            expect(canTransition(OrderStatus.COMPLETED, OrderStatus.REFUNDED)).toBe(true);
        });

        it('returns false for PENDING → PROCESSING (skip state)', () => {
            expect(canTransition(OrderStatus.PENDING, OrderStatus.PROCESSING)).toBe(false);
        });

        it('returns false for PENDING → SHIPPED', () => {
            expect(canTransition(OrderStatus.PENDING, OrderStatus.SHIPPED)).toBe(false);
        });

        it('returns false for PENDING → DELIVERED', () => {
            expect(canTransition(OrderStatus.PENDING, OrderStatus.DELIVERED)).toBe(false);
        });

        it('returns false for PENDING → COMPLETED', () => {
            expect(canTransition(OrderStatus.PENDING, OrderStatus.COMPLETED)).toBe(false);
        });

        it('returns false for PENDING → REFUNDED', () => {
            expect(canTransition(OrderStatus.PENDING, OrderStatus.REFUNDED)).toBe(false);
        });

        it('returns false for PENDING → PENDING (self-loop)', () => {
            expect(canTransition(OrderStatus.PENDING, OrderStatus.PENDING)).toBe(false);
        });

        it('returns false for SHIPPED → PROCESSING (backward)', () => {
            expect(canTransition(OrderStatus.SHIPPED, OrderStatus.PROCESSING)).toBe(false);
        });

        it('returns false for CANCELLED → PENDING (terminal)', () => {
            expect(canTransition(OrderStatus.CANCELLED, OrderStatus.PENDING)).toBe(false);
        });

        it('returns false for CANCELLED → PAID (terminal)', () => {
            expect(canTransition(OrderStatus.CANCELLED, OrderStatus.PAID)).toBe(false);
        });

        it('returns false for REFUNDED → PENDING (terminal)', () => {
            expect(canTransition(OrderStatus.REFUNDED, OrderStatus.PENDING)).toBe(false);
        });

        it('returns false for DELIVERED → PAID (backward)', () => {
            expect(canTransition(OrderStatus.DELIVERED, OrderStatus.PAID)).toBe(false);
        });

        it('returns false for COMPLETED → PENDING', () => {
            expect(canTransition(OrderStatus.COMPLETED, OrderStatus.PENDING)).toBe(false);
        });
    });

    // ─── assertTransition ────────────────────────────────────────────────────

    describe('assertTransition', () => {
        it('does not throw for valid transition PENDING → PAID', () => {
            expect(() => assertTransition(OrderStatus.PENDING, OrderStatus.PAID)).not.toThrow();
        });

        it('does not throw for valid transition PAID → PROCESSING', () => {
            expect(() => assertTransition(OrderStatus.PAID, OrderStatus.PROCESSING)).not.toThrow();
        });

        it('does not throw for valid transition DELIVERED → COMPLETED', () => {
            expect(() => assertTransition(OrderStatus.DELIVERED, OrderStatus.COMPLETED)).not.toThrow();
        });

        it('throws BadRequestException for invalid transition PENDING → PROCESSING', () => {
            expect(() => assertTransition(OrderStatus.PENDING, OrderStatus.PROCESSING)).toThrow(BadRequestException);
        });

        it('throws BadRequestException with INVALID_ORDER_TRANSITION code for non-terminal invalid', () => {
            try {
                assertTransition(OrderStatus.PENDING, OrderStatus.PROCESSING);
                expect(true).toBe(false); // should not reach
            } catch (err) {
                expect(err).toBeInstanceOf(BadRequestException);
                const e = err as BadRequestException;
                const response = e.getResponse() as { code: string; from: string; to: string; allowed: string[] };
                expect(response.code).toBe('INVALID_ORDER_TRANSITION');
                expect(response.from).toBe(OrderStatus.PENDING);
                expect(response.to).toBe(OrderStatus.PROCESSING);
                expect(response.allowed).toContain(OrderStatus.PAID);
            }
        });

        it('throws BadRequestException for transition from terminal CANCELLED', () => {
            expect(() => assertTransition(OrderStatus.CANCELLED, OrderStatus.PENDING)).toThrow(BadRequestException);
        });

        it('throws BadRequestException with terminal message for CANCELLED → PENDING', () => {
            try {
                assertTransition(OrderStatus.CANCELLED, OrderStatus.PENDING);
                expect(true).toBe(false);
            } catch (err) {
                const e = err as BadRequestException;
                const response = e.getResponse() as { code: string; message: string };
                expect(response.code).toBe('INVALID_ORDER_TRANSITION');
                expect(response.message).toContain('terminal state');
            }
        });

        it('throws BadRequestException with terminal message for REFUNDED → PAID', () => {
            try {
                assertTransition(OrderStatus.REFUNDED, OrderStatus.PAID);
                expect(true).toBe(false);
            } catch (err) {
                const e = err as BadRequestException;
                const response = e.getResponse() as { code: string; message: string };
                expect(response.code).toBe('INVALID_ORDER_TRANSITION');
                expect(response.message).toContain('terminal state');
            }
        });

        it('throws with non-terminal message for SHIPPED → PROCESSING (backward)', () => {
            try {
                assertTransition(OrderStatus.SHIPPED, OrderStatus.PROCESSING);
                expect(true).toBe(false);
            } catch (err) {
                const e = err as BadRequestException;
                const response = e.getResponse() as { code: string; message: string };
                expect(response.code).toBe('INVALID_ORDER_TRANSITION');
                // non-terminal: message should contain "Cho phép" or transition arrow
                expect(response.message).toContain('→');
            }
        });
    });

    // ─── isTerminal ──────────────────────────────────────────────────────────

    describe('isTerminal', () => {
        it('returns true for CANCELLED', () => {
            expect(isTerminal(OrderStatus.CANCELLED)).toBe(true);
        });

        it('returns true for REFUNDED', () => {
            expect(isTerminal(OrderStatus.REFUNDED)).toBe(true);
        });

        it('returns false for PENDING', () => {
            expect(isTerminal(OrderStatus.PENDING)).toBe(false);
        });

        it('returns false for PAID', () => {
            expect(isTerminal(OrderStatus.PAID)).toBe(false);
        });

        it('returns false for PROCESSING', () => {
            expect(isTerminal(OrderStatus.PROCESSING)).toBe(false);
        });

        it('returns false for SHIPPED', () => {
            expect(isTerminal(OrderStatus.SHIPPED)).toBe(false);
        });

        it('returns false for DELIVERED', () => {
            expect(isTerminal(OrderStatus.DELIVERED)).toBe(false);
        });

        it('returns false for COMPLETED', () => {
            expect(isTerminal(OrderStatus.COMPLETED)).toBe(false);
        });
    });

    // ─── getAllowedTransitions ───────────────────────────────────────────────

    describe('getAllowedTransitions', () => {
        it('returns [PAID, CANCELLED] for PENDING', () => {
            const result = getAllowedTransitions(OrderStatus.PENDING);
            expect(result).toContain(OrderStatus.PAID);
            expect(result).toContain(OrderStatus.CANCELLED);
            expect(result).toHaveLength(2);
        });

        it('returns empty array for CANCELLED', () => {
            expect(getAllowedTransitions(OrderStatus.CANCELLED)).toEqual([]);
        });

        it('returns empty array for REFUNDED', () => {
            expect(getAllowedTransitions(OrderStatus.REFUNDED)).toEqual([]);
        });

        it('returns [DELIVERED] for SHIPPED', () => {
            expect(getAllowedTransitions(OrderStatus.SHIPPED)).toEqual([OrderStatus.DELIVERED]);
        });

        it('returns [REFUNDED] for COMPLETED', () => {
            expect(getAllowedTransitions(OrderStatus.COMPLETED)).toEqual([OrderStatus.REFUNDED]);
        });

        it('returns PROCESSING, CANCELLED, REFUNDED for PAID', () => {
            const result = getAllowedTransitions(OrderStatus.PAID);
            expect(result).toContain(OrderStatus.PROCESSING);
            expect(result).toContain(OrderStatus.CANCELLED);
            expect(result).toContain(OrderStatus.REFUNDED);
            expect(result).toHaveLength(3);
        });
    });

    // ─── OrderPlacedEvent ────────────────────────────────────────────────────

    describe('OrderPlacedEvent', () => {
        it('constructs with payload', () => {
            const payload = {
                orderId: 'order-1',
                orderNumber: 'ORD-001',
                groupId: null,
                userId: 'user-1',
                shopId: 'shop-1',
                shopName: 'Test Shop',
                totalPrice: '100.00',
                currencyCode: 'VND',
                items: [{ skuId: 'sku-1', qty: 2 }],
                occurredAt: new Date('2025-01-01'),
            };
            const event = new OrderPlacedEvent(payload);
            expect(event.payload).toEqual(payload);
        });

        it('accepts groupId as string', () => {
            const event = new OrderPlacedEvent({
                orderId: 'o',
                orderNumber: 'N',
                groupId: 'grp-1',
                userId: 'u',
                shopId: 's',
                shopName: 'S',
                totalPrice: '0',
                currencyCode: 'VND',
                items: [],
                occurredAt: new Date(),
            });
            expect(event.payload.groupId).toBe('grp-1');
        });
    });

    // ─── order-events constants ──────────────────────────────────────────────

    describe('order-events constants', () => {
        it('ORDERS_EVENTS_EXCHANGE is defined', () => {
            expect(ORDERS_EVENTS_EXCHANGE).toBe('orders.events');
        });

        it('ORDERS_DLX_EXCHANGE is defined', () => {
            expect(ORDERS_DLX_EXCHANGE).toBe('orders.dlx');
        });

        it('ORDER_ROUTING_KEYS has all lifecycle keys', () => {
            expect(ORDER_ROUTING_KEYS.PLACED).toBe('order.placed');
            expect(ORDER_ROUTING_KEYS.PAID).toBe('order.paid');
            expect(ORDER_ROUTING_KEYS.PROCESSING).toBe('order.processing');
            expect(ORDER_ROUTING_KEYS.SHIPPED).toBe('order.shipped');
            expect(ORDER_ROUTING_KEYS.DELIVERED).toBe('order.delivered');
            expect(ORDER_ROUTING_KEYS.COMPLETED).toBe('order.completed');
            expect(ORDER_ROUTING_KEYS.CANCELLED).toBe('order.cancelled');
            expect(ORDER_ROUTING_KEYS.REFUNDED).toBe('order.refunded');
        });
    });
});
