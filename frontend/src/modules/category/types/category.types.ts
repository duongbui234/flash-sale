// Tree node trả về từ GET /categories/tree — children được nest sẵn ở BE.
export interface CategoryNode {
    id: string;
    name: string;
    slug: string;
    iconUrl: string | null;
    level: number;
    position: number;
    parentId: string | null;
    isActive: boolean;
    children?: CategoryNode[];
}

// Item trong breadcrumb path (root → leaf).
export interface BreadcrumbItem {
    id: string;
    name: string;
    slug: string;
}
