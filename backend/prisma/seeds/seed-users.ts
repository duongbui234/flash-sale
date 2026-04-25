import { Role } from '../../src/generated/prisma/client.js';
import { faker } from '@faker-js/faker/locale/vi';
import bcrypt from 'bcrypt';
import { v7 as uuidv7 } from 'uuid';
import { createPrisma, config, batchCreate } from './shared.js';

const prisma = createPrisma();

async function seedUsers(): Promise<void> {
  console.log('👤 Seeding Users...');
  const hashedPw = await bcrypt.hash('Password123!', 10);

  // 1 Admin cố định
  await prisma.user.create({
    data: {
      id: uuidv7(),
      email: 'admin@flashsale.com',
      password: hashedPw,
      name: 'Super Admin',
      phone: '0901234567',
      role: Role.ADMIN,
    },
  });
  console.log('  ✅ Admin: admin@flashsale.com / Password123!');

  // 99,999 regular users
  await batchCreate(
    'Users',
    config.users - 1,
    (offset, size) =>
      Array.from({ length: size }, (_, i) => ({
        id: uuidv7(),
        email: `user_${(offset + i + 1).toString().padStart(6, '0')}@flashsale.com`,
        password: hashedPw,
        name: faker.person.fullName(),
        phone: `0${faker.string.numeric(9)}`,
        role: Role.USER,
      })),
    (batch) => prisma.user.createMany({ data: batch }),
  );

  console.log(`  📊 Total Users: ${config.users.toLocaleString()}\n`);
}

seedUsers()
  .catch((e) => { console.error('❌ Seed Users failed:', e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
