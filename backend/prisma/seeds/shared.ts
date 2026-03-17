import 'dotenv/config';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';

// ==================== CONFIG ====================
export const BATCH_SIZE = 5_000;

export const config = {
  users: 50_000,
  shops: 2_500,
  products: 50_000,
  campaigns: 25,
  coupons: 2_500,
  carts: 25_000,
  cartItems: 100_000,
  orders: 150_000,
  orderItems: 400_000,
};

// ==================== PRISMA CLIENT FACTORY ====================
export function createPrisma(): PrismaClient {
  const adapter = new PrismaPg({ connectionString: process.env['DATABASE_URL']! });
  return new PrismaClient({ adapter });
}

// ==================== HELPERS ====================

/** Chọn ngẫu nhiên 1 phần tử từ mảng */
export function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

/**
 * Batch insert với progress logging.
 * Chia nhỏ total thành từng batch BATCH_SIZE records,
 * tránh OOM khi insert hàng trăm nghìn records.
 */
export async function batchCreate<T>(
  label: string,
  total: number,
  generate: (offset: number, size: number) => T[],
  insert: (batch: T[]) => Promise<unknown>,
): Promise<void> {
  for (let offset = 0; offset < total; offset += BATCH_SIZE) {
    const size = Math.min(BATCH_SIZE, total - offset);
    const batch = generate(offset, size);
    await insert(batch);
    console.log(
      `  ✅ ${label}: ${(offset + size).toLocaleString()} / ${total.toLocaleString()}`,
    );
  }
}

/**
 * Lấy mẫu ngẫu nhiên ID từ DB thay vì giữ toàn bộ trong RAM.
 * Giới hạn 2000 mẫu — đủ để random mà không tốn bộ nhớ.
 */
export async function sampleIds(
  prisma: PrismaClient,
  model: string,
  limit = 2000,
): Promise<string[]> {
  const rows = await (prisma as any)[model].findMany({
    select: { id: true },
    take: limit,
  });
  return rows.map((r: { id: string }) => r.id);
}
