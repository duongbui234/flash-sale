# Sổ Tay Kiến Trúc Hệ Thống: Phase 1 (Foundation & Infrastructure)
*Tài liệu đúc kết các bài học cốt lõi từ các cuộc hội thoại mentoring, phục vụ cho việc maintain hệ thống quy mô lớn (E-commerce Flash Sale).*

---

## 1. Tư Duy Quản Lý Bộ Nhớ (Memory Management)
Khi thực hiện seeding hàng triệu bản ghi, chúng ta đã đụng phải giới hạn bộ nhớ của Node.js (V8 Engine giới hạn RAM ~1.5GB mặc định).
* **Bài học:** Không bao giờ load toàn bộ mảng dữ liệu khổng lồ vào RAM cùng một lúc (Single-process).
* **Giải pháp:** Sử dụng kiến trúc Multi-process (chạy nhiều script seed song song) kết hợp với Batch Insert (chèn từng cụm nhỏ như 5.000 records/lần). 

## 2. NestJS Architecture: IoC Container & Dependency Injection (DI)
Kiến trúc cốt lõi làm nên sự mạnh mẽ của NestJS. Node.js thuần (Express) thường gặp rác code khi các module gọi nhau chéo ngoe (Spaghetti code). NestJS giải quyết bằng Nguyên lý Đảo ngược Quyền Điều khiển (IoC):
* **`@Injectable()`:** Đánh dấu một Service (ví dụ: `RedisService`) là một món hàng có sẵn trong kho. Lập trình viên không bao giờ được dùng từ khóa `new Service()` bằng tay phân tán khắp nơi.
* **IoC Container:** Lò đúc trung tâm của máy chủ. Khi ứng dụng khởi động, lò này tự động tạo ra một bản sao duy nhất (Singleton) của Service đó. Bất kỳ Controller/Service nào cần dùng chỉ việc "ngửa tay xin" ở hàm `constructor()`.
* **`@Global()` & `@Module()`:** `@Module()` giúp đóng gói code theo nghiệp vụ (Domain-driven). `@Global()` biến một Module hạ tầng (như Redis, Database) thành không khí dùng chung, tránh việc phải `imports` lặp đi lặp lại ở hàng chục file khác hây rác code. Tuy nhiên LUÔN phải cắm nó vào bo mạch chủ `app.module.ts` thì app mới chạy được.

## 3. Vòng Đời Ứng Dụng (Lifecycle Hooks) & Readiness Probe
Không bao giờ kết nối Database hoặc Redis bên trong hàm `constructor()`. `constructor()` chạy đồng bộ ngay lúc khởi tạo object, không thể dùng `await`.
* **`onModuleInit()`:** Sử dụng hook này để thiết lập kết nối (bắt hệ thống phải `await`). Chỉ khi kết nối thành công, Server mới chịu mở cổng HTTP (Port 3000) tiếp khách. Ở môi trường K8s/Docker, điều này gọi là vòng kiểm tra Readiness Probe (sẵn sàng đón traffic).
* **`onModuleDestroy()`:** Sử dụng cho mục đích **Graceful Shutdown** (Chết văn minh). Khi quá trình triển khai nội bộ (PM2 auto-restart) diễn ra, hàm này xin hoãn tử hình vài giây để chạy lệnh `quit()` giúp hoàn tất các request mạng đang xử lý dang dở thay vì "rút phích cắm" `disconnect()`, tránh làm hỏng luồng thanh toán hoặc trừ kho flash sale.

## 4. Redis Trọng Tâm (Redis vs Memcached)
Trong ứng dụng E-commerce Flash Sale, Redis được phong làm trái tim thứ 2 của hệ thống, vượt trội hoàn toàn Memcached.
* Mặc dù cùng chạy trên RAM, Memcached chỉ hiểu chuỗi (Key-Value thuần), khiến ta tốn hiệu năng mã hóa/giải mã (JSON.stringify) liên tục.
* Redis là "Data Structure Server", hỗ trợ thao tác trực tiếp với Hash, List, Set, giúp xử lý giỏ hàng với tốc độ O(1) và băng thông cực nhỏ.
* **Đặc tính sống còn:** Redis hỗ trợ Pub/Sub để làm realtime message, cơ chế đếm tuổi TTL để chặn spam/DDoS, và đặc biệt cung cấp công cụ khóa phân chuyên sâu (Distributed Lock - REDLOCK) để xử lý tranh chấp cấp độ hàng ngàn luồng (Concurrency) chống Over-selling (Bán lố hàng tồn).

## 5. Strict Mode & Fallback Biến Môi Trường (DevOps Mindset)
* Khi code TypeScript ở chuẩn Senior (`"strict": true`), cấm dùng kiểu `any` và cẩn thận với lỗi `undefined` tại constructor. Sử dụng toán tử non-null assertion (`!`) khi mình nắm chắc biến đó sẽ được cung cấp ở Lifecycle.
* Khi gọi biến môi trường qua `process.env`, LỖI NHÂN SỰ (DevOps quên cấu hình) là thường trực. Code tốt luôn phải tự cứu mình bằng các giá trị dự phòng. Ví dụ: `process.env.REDIS_PORT ? parseInt(process.env.REDIS_PORT) : 6379`.
