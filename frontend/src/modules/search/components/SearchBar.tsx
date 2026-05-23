'use client';
import { Search, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { SearchAutocomplete } from './SearchAutocomplete';

/**
 * Editorial search bar — underline-only chassis, no buttons. Press Enter
 * to submit; the icon is just a visual cue. Focus state thickens the
 * bottom rule to ink.
 */
export function SearchBar() {
    const router = useRouter();
    const [value, setValue] = useState('');
    const [open, setOpen] = useState(false);
    const [focused, setFocused] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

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

    function clear() {
        setValue('');
        setOpen(false);
        inputRef.current?.focus();
    }

    return (
        <div ref={containerRef} className="relative w-full max-w-2xl">
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    submit();
                }}
                className={`group flex items-center gap-3 border-b transition-colors ${
                    focused ? 'border-ink' : 'border-haze'
                }`}
            >
                <Search
                    className={`h-4 w-4 shrink-0 transition-colors ${
                        focused ? 'text-ink' : 'text-ash'
                    }`}
                    strokeWidth={1.5}
                />
                <input
                    ref={inputRef}
                    type="text"
                    value={value}
                    onChange={(e) => {
                        setValue(e.target.value);
                        setOpen(true);
                    }}
                    onFocus={() => {
                        setFocused(true);
                        if (value.length > 0) setOpen(true);
                    }}
                    onBlur={() => setFocused(false)}
                    placeholder="Tìm sản phẩm, người bán, bộ sưu tập…"
                    className="flex-1 bg-transparent py-3 text-base text-ink placeholder:text-ash focus:outline-none"
                    aria-label="Tìm kiếm sản phẩm"
                />
                {value && (
                    <button
                        type="button"
                        onClick={clear}
                        aria-label="Xoá từ khoá"
                        className="text-ash hover:text-ink transition-colors"
                    >
                        <X className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                )}
                <kbd className="hidden sm:inline-flex items-center gap-1 border border-haze px-1.5 py-0.5 text-[10px] font-medium text-ash uppercase tracking-[0.15em]">
                    Enter
                </kbd>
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
