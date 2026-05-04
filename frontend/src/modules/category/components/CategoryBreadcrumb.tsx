'use client';
import Link from 'next/link';
import { ChevronRight, Home } from 'lucide-react';
import { useCategoryBreadcrumbQuery } from '../hooks/useCategoryBreadcrumbQuery';

interface Props {
    categoryId: string;
    /**
     * Mode 'browse' → mỗi link dẫn tới `/categories/[slug]` (landing page).
     * Mode 'filter' → mỗi link dẫn tới `/products?categoryId=...` (filter trong list).
     */
    mode?: 'browse' | 'filter';
}

export function CategoryBreadcrumb({ categoryId, mode = 'filter' }: Props) {
    const { data, isLoading } = useCategoryBreadcrumbQuery(categoryId);

    if (isLoading) return <div className="h-5 w-48 bg-muted rounded animate-pulse" />;
    if (!data?.length) return null;

    const buildHref = (slug: string, id: string) =>
        mode === 'browse' ? `/categories/${slug}` : `/products?categoryId=${id}`;

    return (
        <nav className="flex items-center gap-1 text-sm text-muted-foreground flex-wrap">
            <Link href="/" className="flex items-center gap-1 hover:text-primary">
                <Home className="h-3.5 w-3.5" />
                <span>Trang chủ</span>
            </Link>
            {data.map((item, i) => (
                <span key={item.id} className="flex items-center gap-1">
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60" />
                    {i === data.length - 1 ? (
                        <span className="font-medium text-foreground">{item.name}</span>
                    ) : (
                        <Link href={buildHref(item.slug, item.id)} className="hover:text-primary">
                            {item.name}
                        </Link>
                    )}
                </span>
            ))}
        </nav>
    );
}
