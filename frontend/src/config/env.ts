// Parse & validate ENV — không dùng process.env trực tiếp trong business code
export const env = {
    API_URL: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1',
    // MinIO public host + bucket — dùng để derive object URL sau khi PUT presigned.
    // BE return objectKey, FE ghép: `${MINIO_URL}/${objectKey}` → http://localhost:9000/flashsale/2026/05/12/<uuid>.jpg
    MINIO_URL: process.env.NEXT_PUBLIC_MINIO_URL || 'http://localhost:9000/flashsale',
} as const;
