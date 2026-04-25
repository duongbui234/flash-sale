-- Partial composite index cho cursor pagination trên public product listing.
-- WHY:
--   Query: WHERE deleted = 0 + shop.status = 1, ORDER BY created_at DESC, id DESC, LIMIT N
--   Không index: Seq Scan 50k+ rows → Sort (top-N heapsort) → ~16ms, scale O(N)
--   Có index:    Index Scan walk đúng thứ tự sẵn → Nested Loop vào shops_pkey → ~0.2ms, scale O(LIMIT)
-- HOW:
--   Composite (created_at DESC, id DESC) khớp ORDER BY → loại bỏ bước Sort
--   Partial WHERE deleted = 0 → index nhỏ hơn (chỉ cover active products), cache hit tốt hơn
--   Prisma @@index không support WHERE clause → buộc phải dùng raw SQL migration
CREATE INDEX IF NOT EXISTS "products_created_id_active_idx"
    ON "catalog"."products" ("created_at" DESC, "id" DESC)
    WHERE "deleted" = 0;
