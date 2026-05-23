'use client';

import { Package, Clock, Truck } from 'lucide-react';
import { useSellerStatsQuery } from '../hooks/useSellerStatsQuery';

/**
 * Editorial 3-card stats banner — keeps the data visible but in the
 * utilitarian palette: subtle haze cards, ink numerals, ash labels.
 */
export function StatsCardsBanner() {
    const { data, isLoading, isError } = useSellerStatsQuery();

    if (isLoading) {
        return (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
                {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="h-24 animate-pulse border border-haze bg-haze-soft" />
                ))}
            </div>
        );
    }
    if (isError || !data) return null;

    const cards = [
        { label: 'Cần xác nhận', value: data.paid, Icon: Package, accent: 'text-ember' },
        { label: 'Đang xử lý', value: data.processing, Icon: Clock, accent: 'text-amber-glow' },
        { label: 'Đang giao (7 ngày)', value: data.shipped7d, Icon: Truck, accent: 'text-moss' },
    ];

    return (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-8">
            {cards.map(({ label, value, Icon, accent }) => (
                <div
                    key={label}
                    className="flex items-center gap-4 border border-haze bg-card px-5 py-4"
                >
                    <Icon className={`h-7 w-7 ${accent}`} strokeWidth={1.5} />
                    <div>
                        <p className="text-[11px] uppercase tracking-[0.18em] text-ash">
                            {label}
                        </p>
                        <p className="mt-0.5 font-display tabular text-3xl text-ink">
                            {value}
                        </p>
                    </div>
                </div>
            ))}
        </div>
    );
}
