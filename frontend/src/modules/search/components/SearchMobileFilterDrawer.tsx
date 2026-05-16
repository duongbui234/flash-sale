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
 * Mobile-only bottom sheet (<lg). Floating button bottom-right → mở sheet.
 * Dùng @base-ui Dialog primitive trực tiếp (giống pattern products page) để
 * override positioning thành bottom-sheet thay vì centered modal.
 */
export function SearchMobileFilterDrawer({ facets, filters, onChange }: Props) {
    const [open, setOpen] = useState(false);

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="fixed bottom-4 right-4 z-30 inline-flex items-center gap-1 rounded-full bg-orange-500 px-4 py-3 text-sm font-medium text-white shadow-lg hover:bg-orange-600 lg:hidden"
                aria-label="Mở bộ lọc"
            >
                <Filter className="h-4 w-4" />
                Bộ lọc
            </button>

            <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
                <DialogPrimitive.Portal>
                    <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/40 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 duration-150 lg:hidden" />
                    <DialogPrimitive.Popup className="fixed bottom-0 left-0 right-0 z-50 max-h-[80vh] overflow-auto rounded-t-xl bg-background p-4 shadow-xl outline-none data-open:animate-in data-open:slide-in-from-bottom data-closed:animate-out data-closed:slide-out-to-bottom duration-200 lg:hidden">
                        <div className="mb-4 flex items-center justify-between">
                            <DialogPrimitive.Title className="text-lg font-semibold">
                                Bộ lọc
                            </DialogPrimitive.Title>
                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                className="rounded p-1 hover:bg-gray-100"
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
