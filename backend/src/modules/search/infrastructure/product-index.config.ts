export const PRODUCT_INDEX_SETTINGS = {
    number_of_shards: 1,
    number_of_replicas: process.env.NODE_ENV === 'production' ? 1 : 0,
    analysis: {
        analyzer: {
            vi_analyzer: {
                type: 'custom',
                tokenizer: 'icu_tokenizer',
                filter: ['lowercase', 'icu_folding'],
            },
            vi_search_analyzer: {
                type: 'custom',
                tokenizer: 'icu_tokenizer',
                filter: ['lowercase', 'icu_folding'],
            },
            edge_ngram_analyzer: {
                type: 'custom',
                tokenizer: 'edge_ngram_tokenizer',
                filter: ['lowercase', 'icu_folding'],
            },
        },
        tokenizer: {
            edge_ngram_tokenizer: {
                type: 'edge_ngram',
                min_gram: 2,
                max_gram: 20,
                token_chars: ['letter', 'digit'],
            },
        },
    },
} as const;

export const PRODUCT_INDEX_MAPPINGS = {
    dynamic: 'strict',
    properties: {
        productId: { type: 'keyword' },
        shopId: { type: 'keyword' },
        categoryId: { type: 'keyword' },
        categoryPath: { type: 'keyword' },
        name: {
            type: 'text',
            analyzer: 'vi_analyzer',
            search_analyzer: 'vi_search_analyzer',
            fields: {
                autocomplete: { type: 'text', analyzer: 'edge_ngram_analyzer' },
                raw: { type: 'keyword' },
            },
        },
        description: { type: 'text', analyzer: 'vi_analyzer' },
        minPrice: { type: 'long' },
        maxPrice: { type: 'long' },
        avgRating: { type: 'float' },
        reviewCount: { type: 'integer' },
        soldCount: { type: 'integer' },
        status: { type: 'keyword' },
        isFlashSale: { type: 'boolean' },
        isDeleted: { type: 'boolean' },
        thumbnailUrl: { type: 'keyword', index: false },
        slug: { type: 'keyword' },
        skuAttributes: {
            type: 'nested',
            properties: {
                key: { type: 'keyword' },
                value: { type: 'keyword' },
            },
        },
        createdAt: { type: 'date' },
        updatedAt: { type: 'date' },
    },
} as const;

export function buildIndexName(version: string): string {
    return `products_v${version}`;
}

export function generateIndexVersion(): string {
    const now = new Date();
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const d = String(now.getUTCDate()).padStart(2, '0');
    const h = String(now.getUTCHours()).padStart(2, '0');
    const min = String(now.getUTCMinutes()).padStart(2, '0');
    return `1_${y}${m}${d}${h}${min}`;
}
