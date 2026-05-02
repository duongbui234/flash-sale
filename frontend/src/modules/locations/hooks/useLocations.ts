import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Province, Ward } from '../types/location.types';

const locationKeys = {
    all: ['locations'] as const,
    provinces: () => [...locationKeys.all, 'provinces'] as const,
};

async function loadProvinces(): Promise<Province[]> {
    // Lazy code-split — chỉ load khi user vào /checkout
    const data = await import('../data/vn-2tier-2025.json');
    return data.default as Province[];
}

export function useProvinces() {
    return useQuery({
        queryKey: locationKeys.provinces(),
        queryFn: loadProvinces,
        staleTime: Infinity, // Static data — không refetch
        gcTime: Infinity,
    });
}

export function useWardsByProvince(provinceCode: string | undefined): Ward[] {
    const { data: provinces } = useProvinces();
    return useMemo(() => {
        if (!provinceCode || !provinces) return [];
        const province = provinces.find((p) => p.code === provinceCode);
        return province?.wards ?? [];
    }, [provinces, provinceCode]);
}

export function useProvinceByCode(provinceCode: string | undefined): Province | undefined {
    const { data: provinces } = useProvinces();
    return useMemo(
        () => (provinceCode ? provinces?.find((p) => p.code === provinceCode) : undefined),
        [provinces, provinceCode],
    );
}

export function useWardByCode(provinceCode: string | undefined, wardCode: string | undefined): Ward | undefined {
    const wards = useWardsByProvince(provinceCode);
    return useMemo(() => wards.find((w) => w.code === wardCode), [wards, wardCode]);
}
