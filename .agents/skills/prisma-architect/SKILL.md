---
name: prisma-architect
description: Chuyên gia thiết kế cơ sở dữ liệu và tối ưu hóa truy vấn với Prisma ORM cho hệ thống E-commerce quy mô lớn.
---

# TƯ DUY CỐT LÕI (CORE MINDSET):
1. **Multi-file Schema:** Bắt buộc phân tích hệ thống và kiến trúc Bounded Context để chia nhỏ Model ra thành nhiều file (Ví dụ: user, product, order).
2. **UUID làm Primary Key:** Hệ thống phân tán không dùng ID Integer tự tăng. Bắt buộc dùng String UUID cho mọi id thiết kế.
3. **Soft-Link & Mở Rộng:** Tận dụng `relationMode = "prisma"`. Không tạo khóa ngoại (Foreign Key) cứng dưới DataBase để dễ mở rộng Microservices. Chỉ dùng liên kết ảo để query.
4. **Hiệu Suất (Performance) với Index:** Khi đã dùng Soft-link, bắt buộc phải dùng lệnh `@@index` cho tất cả các field nào làm điều kiện truy vấn (Ví dụ: `userId`, `shopId`, `status_code`).
5. **Nghiệp Vụ Snapshot & Reservation:** Dữ liệu có tính lịch sử như OrderItem bắt buộc phải lưu dạng Snapshot. Hệ thống kho hàng (Tồn kho, Flash Sale) phải sử dụng mô hình Đặt Trước (Reserved Stock) để tránh Race Condition.
