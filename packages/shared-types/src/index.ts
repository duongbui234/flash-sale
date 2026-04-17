// @flash-sale/shared-types — Public API

// Permissions / Authorization
export { PERMISSIONS, PERMISSION_DEFS, ROLE_PERMISSIONS, ROLE_HIERARCHY } from './permissions';
export type { AppPermission, PermissionDef } from './permissions';

// API contract types (response envelope, pagination, errors)
export type {
    ResponseDto,
    ErrorDto,
    PaginationQuery,
    PaginationMeta,
    PaginatedData,
    CursorPaginationQuery,
    CursorPaginatedData,
} from './dto';

// Domain enums (mirror Prisma enums)
export { Role, ApplicationStatus, CartStatus, OrderStatus, DiscountType, FileStatus, PaymentStatus } from './enums';
