'use client';

import { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useProvinceByCode, useProvinces, useWardByCode, useWardsByProvince } from '../hooks/useLocations';
import { searchWards } from '../lib/search';

// Styles dùng chung cho trigger button — khớp với Button variant="outline"
const triggerClass =
    'inline-flex w-full items-center justify-between rounded-lg border border-border bg-background px-2.5 h-8 text-sm font-medium whitespace-nowrap transition-all hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 outline-none select-none';

interface ProvinceComboboxProps {
    value: string;
    onChange: (provinceCode: string) => void;
    placeholder?: string;
}

export function ProvinceCombobox({ value, onChange, placeholder = 'Chọn tỉnh/thành...' }: ProvinceComboboxProps) {
    const [open, setOpen] = useState(false);
    const { data: provinces, isLoading } = useProvinces();
    const selected = useProvinceByCode(value);

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger className={triggerClass} disabled={isLoading} aria-expanded={open}>
                {selected ? selected.nameWithType : placeholder}
                <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
            </PopoverTrigger>
            <PopoverContent className="w-[var(--available-width,320px)] p-0" align="start">
                <Command>
                    <CommandInput placeholder="Tìm tỉnh/thành..." />
                    <CommandList>
                        <CommandEmpty>Không tìm thấy.</CommandEmpty>
                        <CommandGroup>
                            {(provinces ?? []).map((province) => (
                                <CommandItem
                                    key={province.code}
                                    value={`${province.nameWithType} ${province.name}`}
                                    onSelect={() => {
                                        onChange(province.code);
                                        setOpen(false);
                                    }}
                                >
                                    <Check
                                        className={cn(
                                            'mr-2 h-4 w-4',
                                            value === province.code ? 'opacity-100' : 'opacity-0',
                                        )}
                                    />
                                    {province.nameWithType}
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}

interface WardComboboxProps {
    provinceCode: string;
    value: string;
    onChange: (wardCode: string) => void;
    placeholder?: string;
}

export function WardCombobox({ provinceCode, value, onChange, placeholder = 'Chọn phường/xã...' }: WardComboboxProps) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const wards = useWardsByProvince(provinceCode);
    const selected = useWardByCode(provinceCode, value);

    const filtered = searchWards(wards, query);

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger className={triggerClass} disabled={!provinceCode} aria-expanded={open}>
                {selected ? selected.nameWithType : placeholder}
                <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
            </PopoverTrigger>
            <PopoverContent className="w-[var(--available-width,320px)] p-0" align="start">
                <Command shouldFilter={false}>
                    <CommandInput placeholder="Tìm phường/xã..." value={query} onValueChange={setQuery} />
                    <CommandList>
                        <CommandEmpty>Không tìm thấy phường/xã phù hợp.</CommandEmpty>
                        <CommandGroup>
                            {filtered.map((ward) => (
                                <CommandItem
                                    key={ward.code}
                                    value={ward.code}
                                    onSelect={() => {
                                        onChange(ward.code);
                                        setOpen(false);
                                        setQuery('');
                                    }}
                                >
                                    <Check
                                        className={cn(
                                            'mr-2 h-4 w-4',
                                            value === ward.code ? 'opacity-100' : 'opacity-0',
                                        )}
                                    />
                                    <div className="flex flex-col">
                                        <span>{ward.nameWithType}</span>
                                        {ward.legacyDistrict && (
                                            <span className="text-xs text-muted-foreground">
                                                — thuộc {ward.legacyDistrict.name} cũ
                                            </span>
                                        )}
                                    </div>
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}
