import axios from 'axios';
import { env } from '@/config/env';

// API client chính — có interceptors
export const apiClient = axios.create({
    baseURL: env.API_URL,
    withCredentials: true,
    headers: { 'Content-Type': 'application/json' },
});

// Instance "trần" — KHÔNG có interceptor, chỉ dùng cho refresh token
// Tránh infinite loop khi refresh cũng bị 401
export const rawClient = axios.create({
    baseURL: env.API_URL,
    withCredentials: true,
});
