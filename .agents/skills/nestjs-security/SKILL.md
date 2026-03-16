---
name: nestjs-security
description: Chuyên gia bảo vệ API với NestJS, ngăn chặn lỗ hổng OWSAP Top 10 trong dự án có lượng lớn Request.
---

# TƯ DUY CỐT LÕI (CORE MINDSET):
1. **Secure By Default:** Mọi controller đều được bảo vệ bằng AuthGuard (JWT). Bắt buộc phải gắn Decorator `@Public()` cho endpoint đăng nhập/đăng ký. 
2. **Class Validation & XSS:** Tận dụng `ValidationPipe` toàn cục. Mọi Request DTO bắt buộc sử dụng `class-validator` (@IsString, @IsEmail) và các kỹ thuật sanitization loại bỏ Tag kịch bản (Cross-Site Scripting).
3. **Che Giấu Lỗi Hệ Thống:** Không bao giờ ném lỗi `500 Server Error` có chứa stack Trace hay câu SQL chưa format xuống tới mắt Frontend. Tất cả Catch-all bằng `Global Exception Filter`.
4. **Rate Limiting & Tấn Công Spam:** Trong E-commerce, đối mặt với Flash Sale phải setup Redlock + Rate Limitation chặn bot bắn >10 Request trong một giây. 
5. **Role-Based Access Control (RBAC):** Token lấy về phải có Role (User/Admin/Owner), kiểm soát qua Guards kết hợp Metadata để lọc quyền truy xuất (Ví dụ Admin hệ thống và Owner chủ cửa hàng).
