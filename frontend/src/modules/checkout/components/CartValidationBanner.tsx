'use client';

import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/config/routes';
import type { CartValidation } from '@/modules/cart';

interface CartValidationBannerProps {
    validation: CartValidation;
}

export function CartValidationBanner({ validation }: CartValidationBannerProps) {
    if (validation.ok) return null;

    return (
        <Card className="p-4 bg-destructive/10 border-destructive/30 mb-4">
            <div className="flex gap-3">
                <AlertTriangle className="h-5 w-5 text-destructive flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                    <h3 className="font-semibold text-sm text-destructive">
                        Có {validation.blocking.length} vấn đề cần xử lý
                    </h3>
                    <ul className="text-xs text-muted-foreground mt-2 space-y-1">
                        {validation.blocking.slice(0, 5).map((issue) => (
                            <li key={issue.itemId}>• {issue.message}</li>
                        ))}
                        {validation.blocking.length > 5 && <li>... và {validation.blocking.length - 5} vấn đề khác</li>}
                    </ul>
                    <Button variant="outline" size="sm" className="mt-3">
                        <Link href={ROUTES.CART}>Xem giỏ hàng</Link>
                    </Button>
                </div>
            </div>
        </Card>
    );
}
