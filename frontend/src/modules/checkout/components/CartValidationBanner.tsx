'use client';

import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { ROUTES } from '@/config/routes';
import type { CartValidation } from '@/modules/cart';

interface CartValidationBannerProps {
    validation: CartValidation;
}

export function CartValidationBanner({ validation }: CartValidationBannerProps) {
    if (validation.ok) return null;

    return (
        <div className="mb-6 border border-rust bg-ember-soft/40 p-5">
            <div className="flex gap-3">
                <AlertTriangle
                    className="h-5 w-5 text-rust shrink-0 mt-0.5"
                    strokeWidth={1.5}
                />
                <div className="flex-1">
                    <p className="font-display text-lg text-rust">
                        {validation.blocking.length} vấn đề cần xử lý
                    </p>
                    <ul className="mt-3 space-y-1 text-sm text-ink/80">
                        {validation.blocking.slice(0, 5).map((issue) => (
                            <li key={issue.itemId} className="flex gap-2">
                                <span className="text-rust">·</span>
                                {issue.message}
                            </li>
                        ))}
                        {validation.blocking.length > 5 && (
                            <li className="text-xs text-ash">
                                … và {validation.blocking.length - 5} vấn đề khác
                            </li>
                        )}
                    </ul>
                    <Link
                        href={ROUTES.CART}
                        className="mt-4 inline-flex items-center gap-2 border border-rust px-4 py-2 text-[11px] font-medium tracking-[0.15em] uppercase text-rust hover:bg-rust hover:text-bone transition-colors"
                    >
                        Xem giỏ hàng
                    </Link>
                </div>
            </div>
        </div>
    );
}
