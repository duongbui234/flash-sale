# CI và SAST

CI dùng Node 24 và pnpm 11.1.2, build `@flash-sale/shared-types` trước lint/test/build. Docker phải build từ workspace root: `docker build -f backend/Dockerfile .`.

SAST giữ gate `pnpm audit --audit-level=high --prod` và TruffleHog. Scanner fail closed khi audit hoặc đọc source lỗi; chỉ báo file/line/rule, không in credential. Redis Lua `.eval` được phân biệt với JavaScript `eval` bằng TypeScript AST. Credential duy nhất được cho phép là fixture Postgres công khai, chính xác trong workflow CI.

Các bản vá dependency bắc cầu nằm trong `pnpm-workspace.yaml`. `query-string@7.1.3` cần patch `.default` khi dùng bản `decode-uri-component` đã vá ESM; regression test chạy MinIO parser thực và Nodemailer JSON transport mà không gọi mạng. React types được đồng bộ và khai báo peer còn thiếu của react-icons qua [packageExtensions](https://pnpm.io/settings).

MCP lấy credential từ môi trường tiến trình: `MCP_DATABASE_URI` và `MCP_REDIS_URI`. Tự cung cấp giá trị trong môi trường riêng; không commit URL có mật khẩu. Kubernetes Secret example dùng placeholder, cần thay bằng secret của deployment.

Integration/E2E setup yêu cầu `TEST_DATABASE_URL` (hoặc `DATABASE_URL`) trỏ đúng database `flash_sale_test`. Guard chạy trước migrate/TRUNCATE và truyền URL đã kiểm tra sang workers/seed. Chỉ dùng database và Redis test riêng, không dùng Redis dev: E2E setup hiện flush DB index 1. CI unit/Lua tests dùng service container Postgres/Redis dùng một lần; không cần dữ liệu dev.

Kiểm chứng bản sửa: audit không còn High/Critical (còn Low/Moderate dưới gate hiện tại); không có ignore advisory hay hạ coverage. Không chạy migration/reindex hay restart ứng dụng dev.
