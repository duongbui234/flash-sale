/**
 * Shared API contract types.
 * Runtime validation (class-validator, Joi, Zod) lives in backend/frontend, not here.
 */

export interface ResponseDto<T> {
    success: boolean;
    data: T;
    msg: string;
}

export interface ErrorDto {
    statusCode: number;
    message: string;
    error?: string;
    correlationId?: string;
    timestamp?: string;
    path?: string;
}

export interface PaginationQuery {
    page?: number;
    limit?: number;
}

export interface PaginationMeta {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
}

export interface PaginatedData<T> {
    items: T[];
    meta: PaginationMeta;
}

export interface CursorPaginationQuery {
    cursor?: string;
    limit?: number;
}

export interface CursorPaginatedData<T> {
    items: T[];
    nextCursor: string | null;
    hasMore: boolean;
}
