'use client';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { Filter, X } from 'lucide-react';
import { useState } from 'react';
import { SearchFiltersSidebar } from './SearchFiltersSidebar';
import type { SearchFacets, SearchFilters } from '../types/search.types';

interface Props {
    facets: SearchFacets | null;
    filters: SearchFilters;
    onChange: (patch: Partial<SearchFilters>) => void;
}

/**
 * Mobile-only bottom sheet (<lg). Floating button bottom-right → opens sheet.
 * Editorial chassis: ink fill, no shadow blowup.
 */
export function SearchMobileFilterDrawer({ facets, filters, onChange }: Props) {
    const [open, setOpen] = useState(false);

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="fixed bottom-5 right-5 z-30 inline-flex items-center gap-2 bg-ink px-5 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-bone shadow-lg hover:bg-rust transition-colors lg:hidden"
                aria-label="Mở bộ lọc"
            >
                <Filter className="h-4 w-4" />
                Bộ lọc
            </button>

            <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
                <DialogPrimitive.Portal>
                    <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-ink/40 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 duration-150 lg:hidden" />
                    <DialogPrimitive.Popup className="fixed bottom-0 left-0 right-0 z-50 max-h-[85vh] overflow-auto bg-bone p-6 outline-none data-open:animate-in data-open:slide-in-from-bottom data-closed:animate-out data-closed:slide-out-to-bottom duration-200 lg:hidden">
                        <div className="mb-6 flex items-center justify-between">
                            <DialogPrimitive.Title className="font-display text-2xl text-ink tracking-tight">
                                Bộ lọc
                            </DialogPrimitive.Title>
                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                className="inline-flex h-9 w-9 items-center justify-center text-ink hover:bg-haze-soft rounded-sm"
                                aria-label="Đóng"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        </div>
                        <SearchFiltersSidebar
                            facets={facets}
                            filters={filters}
                            onChange={(patch) => {
                                onChange(patch);
                                setOpen(false);
                            }}
                        />
                    </DialogPrimitive.Popup>
                </DialogPrimitive.Portal>
            </DialogPrimitive.Root>
        </>
    );
}
