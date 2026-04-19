// Parse & validate ENV — không dùng process.env trực tiếp trong business code
export const env = {
    API_URL: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1',
} as const;
