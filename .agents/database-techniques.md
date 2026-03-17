# 🗄️ Database Techniques — Kỹ Thuật Database Cấp Cao

Tài liệu này tổng hợp các kỹ thuật Database mà **Senior/Staff Engineer tại Big Tech** (Google, Shopee, Grab, Amazon) sử dụng hàng ngày.
Mỗi kỹ thuật được giải thích theo format: **Vấn đề → Giải pháp → Ví dụ thực tế → Áp dụng trong dự án Flash Sale**.

---

## 1. Cursor Pagination (Phân Trang Bằng Con Trỏ)

### Vấn đề
Offset Pagination (`LIMIT 10 OFFSET 90000`) bắt Database **đọc qua 90,000 dòng rồi bỏ đi**, chỉ lấy 10 dòng cuối. Càng về sau → càng chậm kinh hoàng. Với bảng hàng triệu dòng, trang cuối có thể mất **hàng chục giây**.

### Giải pháp
Dùng "Dấu Trang" (Cursor) — ghi nhớ ID cuối cùng của trang trước, trang sau bắt đầu từ đó:
```sql
-- Offset (CHẬM ở trang sau):
SELECT * FROM products LIMIT 10 OFFSET 90000;

-- Cursor (NHANH NHƯ NHAU ở mọi trang):
SELECT * FROM products WHERE id > 'uuid-cuối-trang-trước' ORDER BY id ASC LIMIT 10;
```
Database nhảy thẳng tới vị trí nhờ B-Tree Index → thời gian truy vấn **không đổi** dù ở trang 1 hay trang 10,000.

### Compound Cursor (Con Trỏ Kép) — Nâng cấp cho thực tế

**Vấn đề:** Cursor cơ bản chỉ hoạt động khi `ORDER BY id ASC`. Nhưng thực tế khách hàng muốn sắp xếp theo **giá** (rẻ → đắt), **mới nhất** (createdAt DESC), **bán chạy** (soldCount DESC). Các cột này **không unique** — 500 sản phẩm có thể cùng giá 199,000đ. Nếu cursor chỉ ghi nhớ `price > 199000` → **bỏ sót** sản phẩm cùng giá!

**Giải pháp:** Dùng 2 cột làm cursor: **cột sắp xếp chính + cột unique phụ (id)**:
```sql
-- Sắp xếp theo giá (rẻ → đắt), trang trước kết thúc ở price=199000, id='abc-123'
SELECT * FROM products
WHERE (price > 199000)
   OR (price = 199000 AND id > 'abc-123')
ORDER BY price ASC, id ASC
LIMIT 10;
```
Logic: *"Lấy sản phẩm có giá LỚN HƠN 199,000. HOẶC nếu giá BẰNG 199,000 thì lấy những cái có id SAU 'abc-123'."*

**Ví dụ Prisma — Sản phẩm mới nhất (createdAt DESC):**
```ts
const products = await prisma.product.findMany({
  take: 10,
  orderBy: [
    { createdAt: 'desc' },  // Sắp xếp chính: mới nhất lên trước
    { id: 'desc' },         // Bảo hiểm unique
  ],
  where: {
    OR: [
      { createdAt: { lt: lastCreatedAt } },                        // Cũ hơn dấu trang
      { createdAt: lastCreatedAt, id: { lt: lastId } },            // Cùng ngày, id nhỏ hơn
    ],
  },
});
```

**Quy tắc vàng:**
| Chiều sắp xếp | Toán tử WHERE | Giải thích |
|---|---|---|
| `ASC` (Tăng dần) | `gt` (greater than) | Lấy những cái SAU dấu trang |
| `DESC` (Giảm dần) | `lt` (less than) | Lấy những cái TRƯỚC dấu trang |

**Mã hóa Cursor cho Frontend:** Cursor được encode thành Base64 để Frontend không cần biết cấu trúc bên trong:
```ts
// Backend encode:
const cursor = Buffer.from(JSON.stringify({ createdAt: last.createdAt, id: last.id })).toString('base64');
// → "eyJjcmVhdGVkQXQiOiIyMDI2LTAzLTE1IiwiaWQiOiJ4eXoifQ=="

// Backend decode khi nhận lại:
const { createdAt, id } = JSON.parse(Buffer.from(cursor, 'base64').toString());
```

### Ai dùng
- **Twitter/X**: Feed tweet vô hạn
- **Facebook/Instagram**: Cuộn bảng tin (Infinite Scroll)
- **Shopee**: Danh sách sản phẩm khi lướt xuống

### Áp dụng Flash Sale
- File `seed-inventories.ts` dùng Cursor Pagination để duyệt 50,000 Product IDs từng trang 5,000 mà không tràn RAM.
- Phase 4: API `GET /products?cursor=xxx&limit=20` cho Frontend lướt sản phẩm, hỗ trợ sort theo giá/mới nhất bằng Compound Cursor.

---

## 2. Read Replica (Bản Sao Đọc)

### Vấn đề
Một Database Server duy nhất phải vừa xử lý INSERT/UPDATE (Ghi) vừa xử lý SELECT (Đọc). Trong E-commerce, **90% traffic là ĐỌC** (xem sản phẩm, xem đơn hàng). DB bị nghẽn cổ chai.

### Giải pháp
Tạo bản sao (Replica) của DB Master. Mọi dữ liệu ghi vào Master sẽ tự động đồng bộ (Replication) sang các Replica.
```
                    ┌─► Replica 1 (Đọc)  ← 45% SELECT queries
Client → Load  ────┼─► Replica 2 (Đọc)  ← 45% SELECT queries  
         Balancer   └─► Master   (Ghi)   ← 10% INSERT/UPDATE
```
- **Master**: Chỉ nhận lệnh Ghi (INSERT, UPDATE, DELETE)
- **Replica 1, 2, ...N**: Chỉ nhận lệnh Đọc (SELECT)

### Ai dùng
- **Netflix**: 1 Master + hàng chục Replica trải khắp thế giới
- **Shopee**: Read Replica theo khu vực (VN, SG, TH...)
- **Grab**: Tách DB đọc/ghi cho hệ thống đặt xe realtime

### Lưu ý quan trọng
- **Replication Lag**: Dữ liệu từ Master → Replica có độ trễ (thường 10-100ms). Nếu user vừa đặt hàng (ghi vào Master) rồi refresh ngay (đọc từ Replica) → có thể chưa thấy đơn hàng. Giải pháp: "Read-your-own-writes" — sau khi ghi, đọc lại từ Master trong vài giây.

---

## 3. Optimistic Locking vs Pessimistic Locking

### Vấn đề (Race Condition — Điều Kiện Cạnh Tranh)
Flash Sale: Kho còn 1 sản phẩm. 2 người bấm "Mua" cùng lúc.
```
User A: SELECT stock FROM products WHERE id = 1;  → stock = 1 ✅
User B: SELECT stock FROM products WHERE id = 1;  → stock = 1 ✅
User A: UPDATE products SET stock = 0 WHERE id = 1;  → Mua thành công ✅
User B: UPDATE products SET stock = -1 WHERE id = 1; → Kho ÂM!!! 💀
```

### Giải pháp 1: Optimistic Locking (Khóa Lạc Quan)
Thêm cột `version` vào bảng. Mỗi lần UPDATE phải kèm điều kiện `WHERE version = N`. Nếu ai đó sửa trước → version đã thay đổi → UPDATE trả về 0 rows → biết là bị tranh chấp → retry.
```sql
-- User A: version hiện tại = 5
UPDATE products SET stock = stock - 1, version = 6 WHERE id = 1 AND version = 5;
-- ✅ Thành công, version đã tăng lên 6

-- User B: cũng kỳ vọng version = 5
UPDATE products SET stock = stock - 1, version = 6 WHERE id = 1 AND version = 5;
-- ❌ 0 rows affected! version đã là 6 rồi → Retry hoặc báo "Hết hàng"
```
**Ưu điểm**: Không khóa row, nhiều người đọc cùng lúc, hiệu suất cao.
**Nhược điểm**: Nhiều retry khi tranh chấp cao (Flash Sale 10,000 người).

### Giải pháp 2: Pessimistic Locking (Khóa Bi Quan)
Dùng `SELECT ... FOR UPDATE` — khóa cứng dòng dữ liệu, không ai khác được đọc/ghi cho tới khi Transaction kết thúc.
```sql
BEGIN;
SELECT * FROM products WHERE id = 1 FOR UPDATE; -- 🔒 Khóa row này lại
-- Chỉ MỘT transaction được vào đây tại 1 thời điểm
UPDATE products SET stock = stock - 1 WHERE id = 1;
COMMIT; -- 🔓 Mở khóa
```
**Ưu điểm**: An toàn tuyệt đối, không bao giờ bị conflict.
**Nhược điểm**: Các request khác phải XẾP HÀNG chờ → chậm khi traffic cực cao.

### Ai dùng
- **Stripe** (Thanh toán): Pessimistic Lock cho giao dịch tiền
- **Shopee Flash Sale**: Optimistic Lock + Distributed Lock (Redis Redlock)
- **Ngân hàng**: Pessimistic Lock cho chuyển khoản

### Áp dụng Flash Sale
- Phase 5: Demo cả 2 cách, so sánh hiệu suất dưới load 1000 request/giây.

---

## 4. Materialized View (Bảng Tổng Hợp Đã Tính Sẵn)

### Vấn đề
Trang "Sản Phẩm Bán Chạy" cần query:
```sql
SELECT product_id, SUM(quantity) as total_sold
FROM order_items
GROUP BY product_id
ORDER BY total_sold DESC
LIMIT 100;
```
Với 400,000 OrderItems → mất **vài giây** mỗi lần load trang. 1000 người truy cập cùng lúc = Database cháy.

### Giải pháp
Tạo một "Bảng Ảo" (Materialized View) chứa kết quả đã tính sẵn:
```sql
CREATE MATERIALIZED VIEW top_products AS
  SELECT product_id, SUM(quantity) as total_sold
  FROM order_items
  GROUP BY product_id
  ORDER BY total_sold DESC
  LIMIT 100;

-- Cập nhật mỗi 5 phút (chạy bằng Cron Job)
REFRESH MATERIALIZED VIEW CONCURRENTLY top_products;
```
Query từ View chỉ mất **< 1ms** vì dữ liệu đã được tính sẵn và lưu trên đĩa.

### Ai dùng
- **Amazon**: Trang Best Sellers, "Customers also bought"
- **Tiki**: Sản phẩm bán chạy theo danh mục
- **YouTube**: Video trending (tính sẵn, cập nhật định kỳ)

### Áp dụng Flash Sale
- Phase 4: Tạo Materialized View thống kê top sản phẩm bán chạy.

---

## 5. Table Partitioning (Chia Bảng Theo Thời Gian)

### Vấn đề
Bảng `orders` sau 1 năm có 10 triệu dòng. Query "Đơn hàng tháng 3" phải quét tất cả 10 triệu dòng → cực chậm.

### Giải pháp
Chia bảng lớn thành nhiều bảng nhỏ (Partition) theo khoảng thời gian:
```sql
-- Bảng cha (không chứa dữ liệu trực tiếp)
CREATE TABLE orders (
  id UUID, created_at TIMESTAMP, ...
) PARTITION BY RANGE (created_at);

-- Các bảng con (chứa dữ liệu thật)
CREATE TABLE orders_2026_q1 PARTITION OF orders
  FOR VALUES FROM ('2026-01-01') TO ('2026-04-01');

CREATE TABLE orders_2026_q2 PARTITION OF orders
  FOR VALUES FROM ('2026-04-01') TO ('2026-07-01');
```
Khi query `WHERE created_at BETWEEN '2026-03-01' AND '2026-03-31'`, PostgreSQL **chỉ quét bảng `orders_2026_q1`** (~2.5 triệu dòng) thay vì quét cả 10 triệu.

### Ai dùng
- **Uber**: Hàng tỷ chuyến đi, partition theo ngày
- **Grab**: Log GPS partition theo giờ
- **Ngân hàng**: Giao dịch partition theo tháng/quý

---

## 6. Covering Index (Index Che Phủ)

### Vấn đề
Query bình thường qua Index diễn ra 2 bước:
1. Tìm ID trong Index (nhanh)
2. Quay lại bảng gốc lấy dữ liệu (chậm — gọi là "Heap Lookup")

### Giải pháp
Nhét thêm cột dữ liệu cần thiết VÀO TRONG Index:
```sql
-- Index thường (2 bước: Index → Heap Lookup)
CREATE INDEX idx_orders_user ON orders(user_id);

-- Covering Index (1 bước: chỉ đọc Index là đủ)
CREATE INDEX idx_orders_user ON orders(user_id) INCLUDE (total_price, status);
```
Khi query `SELECT total_price, status FROM orders WHERE user_id = 'xxx'`, PostgreSQL lấy hết dữ liệu từ Index mà **không cần quay lại bảng gốc** → nhanh hơn 2-5 lần.

### Ai dùng
- Mọi hệ thống cần query cực nhanh trên bảng lớn

### Áp dụng Flash Sale
- Phase 4: Tạo Covering Index cho các query phổ biến nhất (đơn hàng theo user, sản phẩm theo shop).

---

## 7. Connection Pooling (Hồ Bơi Kết Nối)

### Vấn đề
Mỗi lần query DB, ứng dụng phải:
1. Mở kết nối TCP → ~30-50ms
2. Xác thực (Authenticate) → ~10ms  
3. Chạy query → ~5ms
4. Đóng kết nối → ~10ms

Tổng: ~75ms chỉ cho 1 query! Nếu 1000 request/giây → 1000 kết nối mở/đóng liên tục → Database nghẹt thở.

### Giải pháp
Tạo sẵn một "Hồ bơi" (Pool) gồm N kết nối luôn mở:
```
Application ──► Pool (20 connections) ──► PostgreSQL
                 ↑
    Request 1 ───┤ (Mượn Conn #3)
    Request 2 ───┤ (Mượn Conn #7)
    Request 3 ───┤ (Chờ... tất cả đang bận)
    Request 1 ───┘ (Trả Conn #3 → Request 3 mượn)
```
Không tạo mới, không đóng — cực nhanh.

### Cấu hình trong Prisma
```
DATABASE_URL="postgresql://user:pass@localhost:5432/db?connection_limit=20&pool_timeout=10"
```
- `connection_limit=20`: Tối đa 20 kết nối song song
- `pool_timeout=10`: Chờ tối đa 10 giây nếu pool đã đầy

### Ai dùng
- **Mọi dự án Backend chuyên nghiệp**. Không pool = tự sát.

---

## 8. Outbox Pattern (Hộp Thư Đi)

### Vấn đề
Khi tạo Order, cần làm 2 việc:
1. Ghi Order vào PostgreSQL
2. Gửi message "OrderPlaced" lên RabbitMQ

Nếu bước 1 thành công nhưng bước 2 thất bại (RabbitMQ chết) → Order nằm trong DB nhưng không ai xử lý → đơn hàng "mất tích".

### Giải pháp
Ghi **đồng thời** vào bảng `orders` VÀ bảng `outbox` trong CÙNG 1 Transaction (All-or-Nothing):
```sql
BEGIN;
INSERT INTO orders (id, user_id, ...) VALUES (...);
INSERT INTO outbox (id, event_type, payload) VALUES (..., 'ORDER_PLACED', '{"orderId": "..."}');
COMMIT;
```
Một Worker riêng (Cron Job) chạy mỗi 5 giây:
1. Đọc bảng `outbox` → lấy các event chưa gửi
2. Gửi lên RabbitMQ
3. Đánh dấu `sent = true`

Nếu RabbitMQ chết → event vẫn nằm an toàn trong bảng `outbox` → Worker retry cho tới khi gửi được.

### Ai dùng
- **Shopee/Lazada**: Đảm bảo đơn hàng không bao giờ mất
- **Stripe**: Đảm bảo webhook thanh toán luôn được gửi
- **Grab**: Đảm bảo thông báo chuyến xe luôn tới tài xế

### Áp dụng Flash Sale
- Phase 6: Implement Outbox Pattern kết hợp RabbitMQ cho luồng đặt hàng.

---

## 9. Inventory Reservation (Kho Giữ Chỗ)

### Vấn đề
Khách A đặt hàng (chưa thanh toán), Khách B vào thấy "Hết hàng". Nhưng Khách A boom hàng → Khách B mất cơ hội mua.

### Giải pháp
Tách Kho thành 3 trạng thái:
- `totalStock` = Hàng vật lý thực tế trong kho
- `reservedStock` = Hàng đang bị "xí chỗ" (chờ thanh toán)
- **Available = totalStock - reservedStock** = Hàng còn bán được

### Luồng hoạt động
```
1. Khách bấm "Đặt Hàng" → reservedStock += 1 (Xí chỗ)
2a. Thanh toán OK   → reservedStock -= 1, totalStock -= 1 (Xuất kho thật)
2b. Hết giờ/Hủy    → reservedStock -= 1 (Trả lại slot)
```

### Áp dụng Flash Sale
- Bảng `Inventory` với `totalStock`, `reservedStock`, `flashSaleStock`, `flashSaleReserved`, `flashSaleSold` đã được thiết kế sẵn trong schema.

---

## Bảng So Sánh Tổng Hợp

| Kỹ thuật | Giải quyết vấn đề | Phase áp dụng |
|----------|-------------------|:-------------:|
| Cursor Pagination | Phân trang chậm | Phase 4 |
| Read Replica | DB nghẽn do quá nhiều SELECT | Production |
| Optimistic/Pessimistic Lock | Race Condition (bán quá số) | Phase 5 |
| Materialized View | Query tổng hợp chậm | Phase 4 |
| Table Partitioning | Bảng quá lớn (>10M rows) | Production |
| Covering Index | Heap Lookup chậm | Phase 4 |
| Connection Pooling | Tạo/đóng kết nối liên tục | Phase 1 ✅ |
| Outbox Pattern | Message Queue mất message | Phase 6 |
| Inventory Reservation | Flash Sale bán quá số | Phase 5 |
