import { v7 as uuidv7 } from 'uuid';
import { createPrisma } from './shared.js';

const prisma = createPrisma();

interface SeedNode {
    slug: string;
    name: string;
    children?: SeedNode[];
}

// Cây category demo: 3 tầng, đủ để test closure table + breadcrumb + descendants.
const tree: SeedNode[] = [
    {
        slug: 'dien-tu',
        name: 'Điện tử',
        children: [
            {
                slug: 'dien-thoai',
                name: 'Điện thoại',
                children: [
                    { slug: 'iphone', name: 'iPhone' },
                    { slug: 'samsung', name: 'Samsung' },
                    { slug: 'xiaomi', name: 'Xiaomi' },
                ],
            },
            {
                slug: 'laptop',
                name: 'Laptop',
                children: [
                    { slug: 'macbook', name: 'MacBook' },
                    { slug: 'dell', name: 'Dell' },
                ],
            },
            { slug: 'phu-kien', name: 'Phụ kiện' },
        ],
    },
    {
        slug: 'thoi-trang',
        name: 'Thời trang',
        children: [
            {
                slug: 'ao',
                name: 'Áo',
                children: [
                    { slug: 'ao-thun', name: 'Áo thun' },
                    { slug: 'ao-so-mi', name: 'Áo sơ mi' },
                ],
            },
            { slug: 'quan', name: 'Quần' },
            { slug: 'giay', name: 'Giày' },
        ],
    },
    {
        slug: 'gia-dung',
        name: 'Gia dụng',
        children: [
            { slug: 'do-bep', name: 'Đồ bếp' },
            { slug: 'noi-that', name: 'Nội thất' },
        ],
    },
];

async function insertNode(node: SeedNode, parentId: string | null, level: number, position: number): Promise<string> {
    const id = uuidv7();
    await prisma.category.create({
        data: {
            id,
            slug: node.slug,
            name: node.name,
            parentId,
            level,
            position,
            isActive: true,
        },
    });

    // Self-closure
    await prisma.categoryClosure.create({
        data: { ancestorId: id, descendantId: id, depth: 0 },
    });

    // Copy parent's closures với depth+1 → ancestors của node mới.
    // Cast ::uuid bắt buộc vì column native UUID type — Postgres strict không tự cast text sang uuid trong assignment/comparison.
    if (parentId) {
        await prisma.$executeRaw`
            INSERT INTO "catalog"."category_closures" ("ancestor_id", "descendant_id", "depth")
            SELECT "ancestor_id", ${id}::uuid, "depth" + 1
            FROM "catalog"."category_closures"
            WHERE "descendant_id" = ${parentId}::uuid
        `;
    }

    if (node.children) {
        let pos = 0;
        for (const child of node.children) {
            await insertNode(child, id, level + 1, pos++);
        }
    }
    return id;
}

async function seedCategories(): Promise<void> {
    console.log('🗂  Seeding Categories...');

    let pos = 0;
    for (const root of tree) {
        await insertNode(root, null, 0, pos++);
    }

    const total = await prisma.category.count();
    const closureTotal = await prisma.categoryClosure.count();
    console.log(`  📊 Total Categories: ${total}`);
    console.log(`  📊 Total Closures:   ${closureTotal}\n`);
}

seedCategories()
    .catch((e) => {
        console.error('❌ Seed Categories failed:', e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
