# Bảng Thuật Ngữ Anh - Việt (Glossary)

Tài liệu giải thích tất cả thuật ngữ kỹ thuật trong dự án. Dùng làm tài liệu tra cứu khi đọc code hoặc chuẩn bị phỏng vấn.

---

## 🏗️ Architecture (Kiến trúc)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **Microservices** | Kiến trúc vi dịch vụ | Chia app thành nhiều service nhỏ, chạy độc lập, giao tiếp qua API/Message |
| **Modular Monolith** | Nguyên khối theo module | Chung 1 app nhưng chia code thành module tách rời, dễ tách Microservice sau |
| **Event-Driven Architecture** | Kiến trúc hướng sự kiện | Service giao tiếp bằng event thay vì gọi trực tiếp |
| **Clean Architecture** | Kiến trúc sạch | Tách business logic ra khỏi framework/DB. Lớp trong không phụ thuộc lớp ngoài |
| **Hexagonal Architecture** | Kiến trúc lục giác | Tên khác của Clean Architecture, nhấn mạnh "Ports & Adapters" |
| **API Gateway** | Cổng giao tiếp API | Điểm vào duy nhất, xử lý routing, auth, rate limiting |
| **CQRS** | Tách đọc/ghi | Dùng model/DB riêng cho Đọc và Ghi để tối ưu hiệu năng |
| **Dependency Injection (DI)** | Tiêm phụ thuộc | Truyền dependency từ ngoài vào thay vì tự tạo. Dễ test và thay thế |
| **Singleton Pattern** | Mẫu đơn thể | Class chỉ có duy nhất 1 instance trong toàn app |
| **Repository Pattern** | Mẫu kho lưu trữ | Lớp trung gian giữa Business Logic và Database. Ẩn chi tiết truy vấn |
| **DTO (Data Transfer Object)** | Đối tượng truyền dữ liệu | Object chuyên dùng để truyền data giữa các layer, không chứa logic |

---

## 💾 Database & Data (Cơ sở dữ liệu)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **ACID** | Tính chất giao dịch | Atomicity, Consistency, Isolation, Durability. DB không bao giờ ở trạng thái lỡ dở |
| **CAP Theorem** | Định lý CAP | Hệ phân tán chỉ đạt 2/3: Consistency, Availability, Partition Tolerance |
| **Indexing** | Đánh chỉ mục | Cấu trúc phụ giúp DB tìm row nhanh (như mục lục sách) |
| **B-Tree Index** | Chỉ mục cây B | Index mặc định. Hỗ trợ `=`, `<`, `>`, `BETWEEN`, `ORDER BY` |
| **Hash Index** | Chỉ mục băm | Chỉ hỗ trợ `=`. Nhanh hơn B-Tree cho exact match |
| **Composite Index** | Chỉ mục kết hợp | Index nhiều cột. Thứ tự cột quan trọng (leftmost prefix) |
| **Partial Index** | Chỉ mục có điều kiện | Chỉ index row thỏa WHERE. Nhỏ gọn hơn full index |
| **Covering Index** | Chỉ mục phủ | Index chứa sẵn data cần lấy, không cần quay lại bảng (INCLUDE clause) |
| **GIN Index** | Chỉ mục đảo ngược tổng quát | Dùng cho Full-text Search hoặc JSONB trong PostgreSQL |
| **Inverted Index** | Chỉ mục đảo ngược | Mỗi từ → danh sách document chứa nó. Elasticsearch dùng kỹ thuật này |
| **EXPLAIN ANALYZE** | Phân tích kế hoạch truy vấn | Lệnh PostgreSQL xem DB dùng Index Scan hay Seq Scan |
| **Query Optimization** | Tối ưu truy vấn | Viết SQL nhanh hơn: tránh `SELECT *`, dùng Index, tránh N+1 |
| **N+1 Query Problem** | Vấn đề truy vấn N+1 | Query 1 lần lấy list + N lần cho từng item. Fix: JOIN hoặc eager loading |
| **Connection Pooling** | Nhóm kết nối | Tái sử dụng connection DB thay vì mở mới mỗi request |
| **Database Replication** | Nhân bản DB | Copy data từ Master → Replica. Master nhận Write, Replica nhận Read |
| **Read Replica** | Bản sao chỉ đọc | DB copy chỉ phục vụ đọc, giảm tải Master |
| **Sharding** | Phân mảnh dữ liệu | Chia data ra nhiều DB server theo key (user_id % 4) |
| **Partitioning** | Phân vùng bảng | Chia bảng lớn thành phân vùng nhỏ theo range/list. Cùng 1 DB server |
| **Materialized View** | Khung nhìn vật lý | View được lưu thành bảng thật, refresh theo schedule. Tối ưu report |
| **Migration** | Di chuyển schema | Script version-control thay đổi cấu trúc DB |
| **ORM** | Ánh xạ quan hệ đối tượng | Thao tác DB bằng code thay vì SQL thô (Prisma, TypeORM) |
| **Cursor-based Pagination** | Phân trang theo con trỏ | Phân trang bằng ID/timestamp thay vì OFFSET. Nhanh gấp 10x dataset lớn |
| **Soft Delete** | Xóa mềm | Đánh dấu `deleted_at` thay vì xóa thật. Có thể khôi phục |
| **Database Transaction** | Giao dịch cơ sở dữ liệu | Nhóm nhiều thao tác DB thành 1 đơn vị: tất cả thành công hoặc tất cả rollback |
| **Isolation Levels** | Mức cô lập giao dịch | Read Uncommitted → Read Committed → Repeatable Read → Serializable |

---

## ⚡ Caching & Concurrency (Bộ nhớ đệm & Đồng thời)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **Caching** | Bộ nhớ đệm | Lưu tạm data vào nơi nhanh hơn (RAM/Redis) tránh query DB mỗi lần |
| **Cache Aside (Lazy Loading)** | Cache lười | Check cache. Miss → query DB → ghi cache |
| **Write Through** | Ghi xuyên | Ghi DB + ghi cache đồng thời. Cache luôn đồng bộ |
| **Write Behind (Write Back)** | Ghi sau | Ghi cache trước, async ghi DB sau. Nhanh nhưng rủi ro mất data |
| **Cache Invalidation** | Vô hiệu hóa cache | Xóa cache cũ khi data gốc thay đổi. Bài toán khó nhất |
| **TTL (Time To Live)** | Thời gian sống | Cache tồn tại X giây trước khi tự hết hạn |
| **Cache Stampede** | Hiệu ứng đàn bò | Cache hết hạn → nghìn request đồng loạt chọc DB. Fix: Lock hoặc stale-while-revalidate |
| **Concurrency Control** | Kiểm soát đồng thời | Đảm bảo nhiều process truy cập cùng tài nguyên không gây lỗi |
| **Race Condition** | Điều kiện tranh chấp | 2 process đọc/ghi cùng data đồng thời → kết quả sai |
| **Distributed Lock** | Khóa phân tán | Khóa hoạt động trên nhiều server (Redlock). 1 process thực thi tại 1 thời điểm |
| **Optimistic Locking** | Khóa lạc quan | Không khóa khi đọc. Ghi → check version. Version đã đổi → reject |
| **Pessimistic Locking** | Khóa bi quan | Khóa row ngay khi đọc (`SELECT ... FOR UPDATE`) |
| **Overselling** | Bán lố / vượt kho | Bán nhiều hơn tồn kho thực tế do race condition |
| **Rate Limiting** | Giới hạn tần suất | Chặn user/IP gửi quá nhiều request (max N req/phút) |
| **Throttling** | Điều tiết lưu lượng | Làm chậm request vượt ngưỡng thay vì chặn hoàn toàn |

---

## 📨 Message Queue (Hàng đợi tin nhắn)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **Message Queue** | Hàng đợi tin nhắn | Gửi/nhận message giữa service. Bên gửi không chờ bên nhận |
| **Producer** | Bên gửi | Service bắn message vào Queue |
| **Consumer (Worker)** | Bên nhận | Service rút message từ Queue ra xử lý |
| **Dead Letter Queue (DLQ)** | Hàng đợi thư chết | Queue chứa message lỗi sau nhiều lần retry |
| **Retry Mechanism** | Cơ chế thử lại | Tự động thử lại nếu thất bại. 3-5 lần với delay tăng dần |
| **Acknowledgement (ACK)** | Xác nhận | Consumer báo "xong rồi". Queue mới xóa message |
| **Pub/Sub** | Xuất bản/Đăng ký | 1 Publisher → nhiều Subscriber nhận |
| **Idempotency** | Tính lũy đẳng | Làm N lần vẫn kết quả giống 1 lần. Trừ tiền 2 lần vẫn chỉ trừ 1 |
| **Saga Pattern** | Mẫu Saga | Chuỗi bước giao dịch phân tán. Bước fail → compensating (hoàn tác) |
| **Outbox Pattern** | Mẫu hộp thư đi | Ghi event vào bảng Outbox cùng Transaction. Worker riêng gửi lên Queue |
| **Event Sourcing** | Lưu trữ sự kiện | Lưu mọi thay đổi dạng event. Replay event tái tạo state |
| **Decoupling** | Tách rời phụ thuộc | Service giao tiếp qua Queue. A sập không kéo B sập |
| **Backpressure** | Áp lực ngược | Consumer chậm hơn Producer → Queue phình to. Cần scale Consumer |
| **Exchange** | Bộ chuyển đổi | Trong RabbitMQ: nhận message từ Producer, route đến Queue theo rules |
| **Binding** | Liên kết | Quy tắc nối Exchange với Queue (direct, fanout, topic) |

---

## 🔌 Realtime (Thời gian thực)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **WebSocket** | Kết nối hai chiều | Giữ kết nối mở liên tục Client ↔ Server. Gửi/nhận 2 chiều |
| **Server-Sent Events (SSE)** | Sự kiện từ máy chủ | 1 chiều: Server đẩy data về Client qua HTTP. Nhẹ hơn WebSocket |
| **Long Polling** | Kéo dài kết nối | Client gửi request, Server giữ mở đến khi có data mới |
| **Heartbeat / Ping-Pong** | Nhịp tim | Kiểm tra kết nối còn sống. Ping → Pong |
| **Socket.IO Adapter** | Bộ điều phối Socket.IO | Scale Socket.IO trên nhiều server bằng Redis Adapter |
| **Room / Namespace** | Phòng / Không gian tên | Nhóm socket connections theo topic. Gửi message đến 1 phòng thay vì broadcast |

---

## 🔍 Search & Observability (Tìm kiếm & Giám sát)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **Full-text Search** | Tìm kiếm toàn văn | Tìm trong nội dung text, hỗ trợ tách từ, gần đúng |
| **Analyzer** | Bộ phân tích | Elasticsearch: xử lý text → tokens (tách từ, lowercase, bỏ dấu) |
| **Tokenizer** | Bộ tách từ | "Áo thun nam" → ["áo", "thun", "nam"] |
| **Relevance Scoring** | Chấm điểm liên quan | Elasticsearch tự xếp hạng kết quả (BM25 algorithm) |
| **Structured Logging** | Log có cấu trúc | Log dạng JSON thay vì text thuần. Dễ query, filter |
| **Correlation ID** | Mã định danh xuyên suốt | ID gắn theo 1 request xuyên suốt mọi service → dễ trace |
| **ELK Stack** | Bộ 3 Elastic | Elasticsearch + Logstash + Kibana: thu log → lưu → trực quan |
| **Metrics** | Chỉ số đo lường | Response time, error rate, CPU, RAM, queue depth |
| **Prometheus** | Hệ thống thu Metrics | Pull-based: gọi đến `/metrics` để lấy số liệu |
| **Grafana** | Dashboard trực quan | Vẽ biểu đồ từ Prometheus. Alert khi vượt ngưỡng |
| **Distributed Tracing** | Truy vết phân tán | Theo dõi request đi qua bao nhiêu service, mỗi cái mất bao lâu |
| **Alerting** | Cảnh báo | Tự động thông báo khi metrics vượt ngưỡng |
| **Health Check** | Kiểm tra sức khỏe | Endpoint báo app còn sống không. Load Balancer dùng |

---

## 🔒 Security (Bảo mật)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **JWT (JSON Web Token)** | Token xác thực | Token mã hóa chứa thông tin user. Verify không cần query DB |
| **Access Token** | Token truy cập | Token ngắn hạn (15-30 phút) dùng để gọi API |
| **Refresh Token** | Token làm mới | Token dài hạn (7-30 ngày) dùng lấy Access Token mới |
| **Token Rotation** | Xoay vòng Token | Mỗi lần dùng Refresh Token → sinh cả cặp Access + Refresh mới |
| **OAuth2** | Giao thức ủy quyền | Đăng nhập qua bên thứ 3 (Google, GitHub) |
| **RBAC** | Kiểm soát theo vai trò | Admin, User, Moderator có quyền khác nhau |
| **CORS** | Chia sẻ tài nguyên chéo nguồn | Cho phép/chặn domain khác gọi API |
| **Helmet** | Bảo vệ HTTP Header | Set HTTP Security Headers chống XSS, Clickjacking |
| **Brute-force Protection** | Chống tấn công vét cạn | Khóa sau N lần sai mật khẩu |
| **Input Validation** | Kiểm tra đầu vào | Validate data trước khi xử lý. Chặn SQL Injection, XSS |
| **Hashing (bcrypt)** | Băm mật khẩu | Mã hóa 1 chiều + salt. Không thể giải mã ngược |
| **HMAC** | Mã xác thực tin nhắn | Hash-based Message Authentication Code. Dùng verify Webhook Signature |
| **XSS** | Tấn công chèn script | Cross-Site Scripting: chèn JavaScript độc hại vào trang web |
| **SQL Injection** | Tấn công chèn SQL | Chèn SQL độc hại qua input. Fix: parameterized queries |
| **CSRF** | Giả mạo request | Cross-Site Request Forgery: ép user gửi request không mong muốn |

---

## 🐳 DevOps & Infrastructure (Hạ tầng)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **Container** | Thùng chứa | Đóng gói app + dependencies, chạy ở đâu cũng giống nhau |
| **Docker Compose** | Điều phối container | File YAML chạy nhiều container cùng lúc |
| **Dockerfile** | File cấu hình Docker | Script build Docker Image từ code |
| **CI/CD** | Tích hợp/Triển khai liên tục | Auto test + deploy khi push code |
| **Load Balancer** | Cân bằng tải | Phân phối request đều giữa nhiều server |
| **Reverse Proxy** | Proxy ngược | Server trung gian (Nginx) đứng trước app. SSL, routing, cache static |
| **SSL Termination** | Kết thúc mã hóa SSL | Nginx xử lý HTTPS, forward HTTP về app. App không cần lo SSL |
| **Horizontal Scaling** | Mở rộng ngang | Thêm nhiều server (scale out) |
| **Vertical Scaling** | Mở rộng dọc | Nâng cấp CPU/RAM cho 1 server |
| **Orchestration** | Điều phối | Quản lý hàng trăm container tự động (Kubernetes) |
| **Blue-Green Deployment** | Triển khai xanh-lục | Chạy 2 môi trường song song. Chuyển traffic sang version mới |
| **Rolling Deployment** | Triển khai cuốn chiếu | Thay thế từng server một, không downtime |
| **Zero-downtime Deployment** | Triển khai không gián đoạn | Deploy version mới mà user không bị mất kết nối |
| **PM2** | Quản lý process Node.js | Cluster mode, auto-restart, log management, zero-downtime reload |

---

## 🧠 Node.js Internals (Cốt lõi Node.js)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **Event Loop** | Vòng lặp sự kiện | Cơ chế async của Node.js. Single-thread nhưng không block nhờ I/O callback |
| **Non-blocking I/O** | Nhập/Xuất không chặn | Đọc file/query DB → Node.js tiếp tục xử lý request khác, không đứng chờ |
| **Worker Threads** | Luồng phụ | Chạy code nặng CPU trên thread riêng, tránh block Event Loop |
| **Cluster Mode** | Chế độ cụm | Nhiều process Node.js trên nhiều CPU core |
| **Stream** | Luồng dữ liệu | Đọc/ghi theo chunk thay vì load hết RAM. Dùng cho file lớn |
| **Buffer** | Vùng đệm | Nơi lưu tạm dữ liệu binary trong RAM trước khi xử lý |
| **Middleware** | Phần mềm trung gian | Hàm xử lý nằm giữa Request và Response |
| **Decorator** | Bộ trang trí | Annotation metadata lên class/method. NestJS: `@Controller`, `@Get` |
| **Guard** | Bảo vệ | NestJS: quyết định request có được đi tiếp không (Auth, RBAC) |
| **Interceptor** | Bộ chặn | NestJS: biến đổi data trước/sau khi handler chạy (logging, transform) |
| **Pipe** | Ống xử lý | NestJS: validate/transform data đầu vào trước khi đến handler |
| **Filter (Exception Filter)** | Bộ lọc ngoại lệ | NestJS: bắt exception, trả response format chuẩn |

---

## 📐 Design Principles (Nguyên tắc thiết kế)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **SOLID** | 5 nguyên tắc OOP | S: Single Responsibility, O: Open/Closed, L: Liskov, I: Interface Segregation, D: Dependency Inversion |
| **DRY** | Đừng lặp lại | Don't Repeat Yourself: mỗi logic chỉ viết 1 lần |
| **KISS** | Giữ đơn giản | Keep It Simple, Stupid |
| **YAGNI** | Chưa cần thì đừng làm | You Aren't Gonna Need It |
| **Separation of Concerns** | Tách biệt trách nhiệm | Mỗi module/layer chỉ lo 1 việc |
| **DDD (Domain-Driven Design)** | Thiết kế hướng miền | Tổ chức code theo nghiệp vụ thay vì kỹ thuật |
| **Inversion of Control (IoC)** | Đảo ngược điều khiển | Framework gọi code của bạn, không phải bạn gọi framework |

---

## 🧪 Testing (Kiểm thử)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **Unit Test** | Kiểm thử đơn vị | Test 1 hàm/class riêng lẻ. Mock tất cả dependency |
| **Integration Test** | Kiểm thử tích hợp | Test luồng đầy đủ: API → Service → DB |
| **E2E Test** | Kiểm thử đầu cuối | End-to-End: test toàn bộ app từ UI đến DB |
| **Load Test** | Kiểm thử tải | Bắn nghìn request xem hệ thống chịu bao nhiêu |
| **Stress Test** | Kiểm thử quá tải | Đẩy hệ thống vượt giới hạn để xem nó vỡ ở đâu |
| **Mocking** | Giả lập | Thay dependency thật bằng object giả |
| **Stubbing** | Giả lập kết quả | Định nghĩa sẵn kết quả trả về cho dependency giả |
| **TDD** | Phát triển hướng test | Viết test trước, code sau |
| **Code Coverage** | Độ phủ kiểm thử | % code được test cover. Tool: Istanbul/nyc |
| **Fixture** | Dữ liệu mẫu | Data chuẩn bị sẵn cho test |
| **Supertest** | Kiểm thử HTTP | Thư viện test API endpoint trong Node.js |

---

## 🚀 Performance (Hiệu năng)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **Latency** | Độ trễ | Thời gian từ gửi request → nhận response (ms) |
| **Throughput** | Thông lượng | Số request xử lý được/giây (req/s) |
| **Bottleneck** | Nút cổ chai | Điểm nghẽn làm chậm toàn hệ thống |
| **Peak Load Shaving** | Cắt tải đỉnh | Dùng Queue hấp thụ request đột biến |
| **Circuit Breaker** | Cầu dao ngắt mạch | Ngắt gọi service đang lỗi, tránh domino |
| **Graceful Shutdown** | Tắt máy nhẹ nhàng | Xử lý nốt request → đóng connection → exit. Không "chém ngang" |
| **Graceful Degradation** | Suy giảm duyên dáng | Feature phụ chết nhưng app vẫn chạy (ES chết → fallback PG) |
| **Memory Leak** | Rò rỉ bộ nhớ | RAM tăng dần do object không được giải phóng. App crash |
| **CPU Bound** | Nghẽn CPU | Task nặng tính toán (crypto, image processing). Dùng Worker Threads |
| **I/O Bound** | Nghẽn Nhập/Xuất | Task chờ đọc/ghi file, DB, network. Node.js xử lý tốt dạng này |
| **Horizontal Partitioning** | Phân vùng ngang | Chia row thành các partition theo điều kiện |
| **Connection Saturation** | Bão hòa kết nối | Hết connection trong pool → request mới phải chờ |

---

## 🌐 API Design & Integration (Thiết kế & Tích hợp API)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **RESTful API** | API theo kiểu REST | Thiết kế API theo quy ước HTTP method + URL resource |
| **API Versioning** | Phiên bản API | `/v1/`, `/v2/`: cho phép thay đổi API mà không phá client cũ |
| **Swagger / OpenAPI** | Tài liệu API tự động | Sinh docs từ code. NestJS hỗ trợ `@nestjs/swagger` |
| **GraphQL** | Ngôn ngữ truy vấn API | Client chỉ định chính xác data cần lấy. Tránh over-fetching |
| **gRPC** | Giao thức RPC hiệu năng cao | Binary format (Protocol Buffers). Nhanh hơn REST cho inter-service |
| **Webhook** | Móc web | Server A gọi URL của Server B khi có sự kiện. Giao tiếp 1 chiều |
| **Webhook Signature** | Chữ ký webhook | HMAC hash để verify webhook thật sự đến từ nguồn tin cậy |
| **Presigned URL** | URL có chữ ký tạm | URL cho phép upload/download file trực tiếp lên S3/MinIO. Hết hạn sau N giây |
| **Idempotency Key** | Khóa lũy đẳng | Client gửi kèm unique key → Server đảm bảo không xử lý trùng |
| **Exponential Backoff** | Lùi theo cấp số nhân | Retry delay tăng dần: 1s, 2s, 4s, 8s. Không retry đều đặn gây quá tải |
| **Content Negotiation** | Thương lượng nội dung | Client và Server thỏa thuận format data (JSON, XML) qua header Accept |

---

## 📘 Advanced TypeScript (TypeScript nâng cao)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **Generics** | Kiểu tổng quát | `Repository<T>`: viết 1 lần, dùng cho nhiều kiểu |
| **Utility Types** | Kiểu tiện ích | `Partial<T>`, `Pick<T>`, `Omit<T>`, `Record<K,V>` |
| **Type Guard** | Bảo vệ kiểu | Hàm narrowing kiểu runtime: `user is Admin` |
| **Discriminated Union** | Union phân biệt | `type Result = {ok:true, data:T} \| {ok:false, error:Error}` |
| **Mapped Type** | Kiểu ánh xạ | `{ [P in keyof T]: boolean }` biến mọi field thành boolean |
| **Conditional Type** | Kiểu có điều kiện | `T extends string ? A : B` |
| **Declaration Merging** | Gộp khai báo | Mở rộng type thư viện bên thứ 3 (Express Request thêm field user) |
| **Const Assertion** | Khẳng định hằng | `as const`: biến object thành readonly literal type |
| **Strict Mode** | Chế độ nghiêm ngặt | Bắt lỗi null, undefined, any tại compile-time |
| **Index Signature** | Chữ ký chỉ mục | `{ [key: string]: number }`: object với key bất kỳ |

---

## 🔧 Git & Collaboration (Git & Cộng tác)

| Thuật ngữ | Tiếng Việt | Giải thích ngắn |
|---|---|---|
| **Git Flow** | Quy trình Git | Chiến lược branch: main, develop, feature/*, release/*, hotfix/* |
| **Trunk-based Development** | Phát triển trên nhánh chính | Merge thẳng vào main/trunk, dùng feature flag thay branch |
| **Rebase** | Dựng lại lịch sử | Đặt commit lên "đỉnh" branch mới. Lịch sử sạch hơn merge |
| **Interactive Rebase** | Rebase tương tác | Gom, sửa, xóa commit trước khi push |
| **Cherry-pick** | Chọn commit | Copy 1 commit từ branch khác sang branch hiện tại |
| **Bisect** | Chia đôi tìm bug | Git tự nhị phân để tìm commit gây ra bug |
| **Conventional Commits** | Commit theo quy ước | `feat:`, `fix:`, `chore:`, `docs:`. Auto generate changelog |
| **Pull Request (PR)** | Yêu cầu gộp code | Gửi code để team review trước khi merge |
| **Code Review** | Đánh giá code | Senior review code Junior: tìm bug, code smell, security issue |
