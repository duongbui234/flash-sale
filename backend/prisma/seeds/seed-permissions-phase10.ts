import 'dotenv/config';
import { createPrisma } from './shared.js';

const NEW_PERMS = [
    { key: 'notification:read', description: 'Read own notifications' },
    { key: 'notification:update', description: 'Mark own notifications as read' },
    { key: 'notification_preference:manage', description: 'Manage own notification preferences (per channel/type)' },
];

// Roles that need these perms explicitly (ADMIN gets __ALL__ but we assign directly too)
const ROLES_TO_ASSIGN: string[] = ['USER', 'SELLER', 'ADMIN'];

async function main() {
    const prisma = createPrisma();

    try {
        // 1. Upsert the 3 new permissions
        for (const perm of NEW_PERMS) {
            await prisma.permission.upsert({
                where: { key: perm.key },
                create: { key: perm.key },
                update: {},
            });
            console.log(`  ✅ Upserted permission: ${perm.key}`);
        }

        // 2. Fetch their IDs
        const perms = await prisma.permission.findMany({
            where: { key: { in: NEW_PERMS.map((p) => p.key) } },
        });
        console.log(`\n  Found ${perms.length} permission records in DB`);

        // 3. Assign to each role
        for (const role of ROLES_TO_ASSIGN) {
            for (const perm of perms) {
                await (prisma.rolePermission as any).upsert({
                    where: { role_permissionId: { role, permissionId: perm.id } },
                    create: { role, permissionId: perm.id },
                    update: {},
                });
                console.log(`  ✅ [${role}] → ${perm.key}`);
            }
        }

        console.log('\n🎉 Phase 10 permission seed complete.');
    } finally {
        await prisma.$disconnect();
    }
}

main().catch((e) => {
    console.error('❌ Failed:', e);
    process.exit(1);
});
