'use client';
import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { SearchAutocomplete } from './SearchAutocomplete';

/**
 * Global sticky search bar. Submit (Enter / icon click) → /search?q=...
 * Focus + value≥2 chars → mở autocomplete dropdown. Click outside → đóng.
 */
export function SearchBar() {
    const router = useRouter();
    const [value, setValue] = useState('');
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        function onClickOutside(e: MouseEvent) {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        }
        document.addEventListener('mousedown', onClickOutside);
        return () => document.removeEventListener('mousedown', onClickOutside);
    }, []);

    function submit() {
        const q = value.trim();
        if (!q) return;
        setOpen(false);
        router.push(`/search?q=${encodeURIComponent(q)}`);
    }

    return (
        <div ref={containerRef} className="relative w-full max-w-2xl">
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    submit();
                }}
                className="flex"
            >
                <input
                    type="text"
                    value={value}
                    onChange={(e) => {
                        setValue(e.target.value);
                        setOpen(true);
                    }}
                    onFocus={() => value.length > 0 && setOpen(true)}
                    placeholder="Tìm sản phẩm..."
                    className="flex-1 rounded-l-md border border-r-0 border-orange-500 px-4 py-2 text-sm outline-none focus:border-orange-600"
                    aria-label="Tìm kiếm sản phẩm"
                />
                <button
                    type="submit"
                    className="flex items-center gap-1 rounded-r-md bg-orange-500 px-5 py-2 text-white hover:bg-orange-600"
                    aria-label="Tìm kiếm"
                >
                    <Search className="h-4 w-4" />
                </button>
            </form>
            {open && value.length >= 2 && (
                <SearchAutocomplete
                    query={value}
                    onSelectProduct={(slug) => {
                        setOpen(false);
                        router.push(`/products/${slug}`);
                    }}
                    onSelectSuggestion={(q) => {
                        setOpen(false);
                        setValue(q);
                        router.push(`/search?q=${encodeURIComponent(q)}`);
                    }}
                    onClose={() => setOpen(false)}
                />
            )}
        </div>
    );
}
