---
description: [Khởi Động Tự Động] Quy trình Build Docker và cài môi trường Node.js
---

# 🚀 Workflow Cài Đặt và Khởi Động Dự Án Flash Sale Local

Khi người dùng ra lệnh đọc file workflow này, bạn (AI) hãy lần lượt thực hiện các lệnh command dưới đây (có nhãn `// turbo`) để khởi chạy toàn hệ thống E-commerce đa dịch vụ của họ.

// turbo
1. Kích hoạt Backend Docker Compose bằng lệnh:
```bash
docker compose -f docker-compose.yml up -d
```

// turbo
2. Di chuyển vào thư mục backend và cài đặt thư viện rỗng:
```bash
cd backend && npm install
```

3. Thông báo cho người dùng Database đang nạp cấu trúc và sẵn sàng chờ họ tạo bản Seed Data đầu tiên!
