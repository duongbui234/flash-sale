// Re-export cho convenience — import { apiClient } from '@/shared/lib/api'
export { apiClient, rawClient } from './client';

// Side-effect: register interceptors khi import apiClient
import './interceptors';
