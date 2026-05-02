import type { Ward } from '../types/location.types';

// Chuẩn hoá tiếng Việt — bỏ dấu để fuzzy match
function normalize(str: string): string {
    return str
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '') // Bỏ ký tự dấu kết hợp Unicode
        .replace(/đ/g, 'd') // đ → d
        .replace(/Đ/g, 'd') // Đ → d
        .trim();
}

export function searchWards(wards: Ward[], query: string): Ward[] {
    if (!query.trim()) return wards;

    const q = normalize(query);

    return wards
        .map((ward) => {
            const nameMatch = normalize(ward.nameWithType).includes(q);
            const legacyMatch = ward.legacyDistrict ? normalize(ward.legacyDistrict.name).includes(q) : false;

            // Score: tên hiện tại > tên quận cũ
            let score = 0;
            if (nameMatch) score += 100;
            if (legacyMatch) score += 50;
            if (!nameMatch && !legacyMatch) return null;
            return { ward, score };
        })
        .filter((x): x is { ward: Ward; score: number } => x !== null)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.ward);
}
