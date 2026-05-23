'use client';
import type { SearchFacets, SearchFilters } from '../types/search.types';
import { cn } from '@/lib/utils';

interface Props {
    facets: SearchFacets | null;
    filters: SearchFilters;
    onChange: (patch: Partial<SearchFilters>) => void;
}

const PRICE_BUCKETS = [
    { label: 'Dưới 1tr', from: undefined as number | undefined, to: 1_000_000 as number | undefined },
    { label: '1tr – 5tr', from: 1_000_000 as number | undefined, to: 5_000_000 as number | undefined },
    { label: '5tr – 20tr', from: 5_000_000 as number | undefined, to: 20_000_000 as number | undefined },
    { label: 'Trên 20tr', from: 20_000_000 as number | undefined, to: undefined as number | undefined },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="space-y-3">
            <h3 className="eyebrow">{title}</h3>
            <div className="space-y-1.5">{children}</div>
        </section>
    );
}

function Row({
    checked,
    onClick,
    children,
    count,
}: {
    checked: boolean;
    onClick: () => void;
    children: React.ReactNode;
    count?: number;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={cn(
                'flex w-full items-center justify-between border px-3 py-2 text-sm transition-colors',
                checked
                    ? 'border-ink bg-ink text-bone'
                    : 'border-haze bg-card text-ink hover:border-ink/50',
            )}
        >
            <span className="truncate text-left">{children}</span>
            {count != null && (
                <span className={cn('tabular text-xs', checked ? 'text-bone/60' : 'text-ash')}>
                    {count}
                </span>
            )}
        </button>
    );
}

export function SearchFiltersSidebar({ facets, filters, onChange }: Props) {
    return (
        <aside className="w-full space-y-8">
            {facets?.categories && facets.categories.length > 0 && (
                <Section title="Danh mục">
                    {facets.categories.map((c) => (
                        <Row
                            key={c.categoryId}
                            checked={filters.category === c.categoryId}
                            onClick={() =>
                                onChange({
                                    category:
                                        filters.category === c.categoryId
                                            ? undefined
                                            : c.categoryId,
                                })
                            }
                            count={c.count}
                        >
                            {c.categoryId}
                        </Row>
                    ))}
                </Section>
            )}

            <Section title="Giá">
                {PRICE_BUCKETS.map((b, i) => {
                    const checked = filters.minPrice === b.from && filters.maxPrice === b.to;
                    return (
                        <Row
                            key={i}
                            checked={checked}
                            onClick={() =>
                                onChange(
                                    checked
                                        ? { minPrice: undefined, maxPrice: undefined }
                                        : { minPrice: b.from, maxPrice: b.to },
                                )
                            }
                        >
                            {b.label}
                        </Row>
                    );
                })}
            </Section>

            <Section title="Đánh giá">
                {[4, 3, 1].map((r) => (
                    <Row
                        key={r}
                        checked={filters.rating === r}
                        onClick={() =>
                            onChange({ rating: filters.rating === r ? undefined : r })
                        }
                    >
                        <span className="inline-flex items-center gap-1.5">
                            <span className="text-amber-glow">★</span>
                            {r} sao trở lên
                        </span>
                    </Row>
                ))}
            </Section>
        </aside>
    );
}
