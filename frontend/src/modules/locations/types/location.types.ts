export interface LegacyDistrict {
    name: string;
}

export interface Ward {
    code: string;
    name: string;
    nameWithType: string;
    legacyDistrict?: LegacyDistrict;
}

export interface Province {
    code: string;
    name: string;
    nameWithType: string;
    wards: Ward[];
}
