# Authentication & Authorization — Kiến Thức Cốt Lõi Từ Góc Nhìn Expert

> Tài liệu này tổng hợp TOÀN BỘ kiến thức về Authentication (Xác thực) và Authorization (Phân quyền) 
> mà một Senior Backend Engineer cần nắm vững khi thiết kế hệ thống E-commerce quy mô lớn.

---

## Mục Lục
1. [Phân biệt Authentication vs Authorization](#1-phân-biệt-authentication-vs-authorization)
2. [Các loại Authentication](#2-các-loại-authentication)
3. [JWT Deep Dive](#3-jwt-deep-dive)
4. [OAuth 2.0 Deep Dive](#4-oauth-20-deep-dive)
5. [SSO (Single Sign-On)](#5-sso-single-sign-on)
6. [So sánh tổng hợp](#6-so-sánh-tổng-hợp)
7. [Lựa chọn cho dự án Flash Sale](#7-lựa-chọn-cho-dự-án-flash-sale)
8. [Các lỗ hổng bảo mật phổ biến](#8-các-lỗ-hổng-bảo-mật-phổ-biến)

---

## 1. Phân biệt Authentication vs Authorization

| | Authentication (AuthN) | Authorization (AuthZ) |
|---|---|---|
| **Câu hỏi** | "Mày là **AI**?" | "Mày được phép **LÀM GÌ**?" |
| **Ví dụ** | Nhập email + mật khẩu để chứng minh danh tính | Admin được xóa sản phẩm, User thường thì không |
| **Thời điểm** | Xảy ra **TRƯỚC** | Xảy ra **SAU** khi đã biết danh tính |
| **Cơ chế** | JWT, OAuth, Session, Biometrics | RBAC, ABAC, ACL, Policy-based |

**Lưu ý Expert:** Hầu hết lập trình viên mới nhầm lẫn OAuth là Authentication. Sai! OAuth 2.0 là một **Authorization Framework** (Khung ủy quyền). Chỉ khi kết hợp với lớp **OpenID Connect (OIDC)** bên trên thì OAuth mới trở thành Authentication.

---

## 2. Các Loại Authentication

### 2.1 Basic Authentication (Xác thực Cơ bản)
**Cơ chế:** Mỗi HTTP Request gửi kèm header `Authorization: Basic base64(username:password)`.

```
Client → Server: "Authorization: Basic bmd1eWVudmFuYToxMjM0NTY="
```

**Ưu điểm:**
- Cực kỳ đơn giản, không cần lưu trạng thái (Stateless).

**Nhược điểm chí mạng:**
- Base64 **KHÔNG PHẢI** mã hóa (Encryption). Bất kỳ ai bắt được gói tin (Man-in-the-Middle) đều decode ra mật khẩu trong 1 giây.
- Mật khẩu bay trên mạng **MỖI REQUEST**. 100 request = 100 lần lộ mật khẩu.
- Không có cơ chế hết hạn (Expiration).

**Khi nào dùng:** Chỉ dùng cho Internal API (Server ↔ Server) trong mạng nội bộ, bắt buộc qua HTTPS.

---

### 2.2 Session-based Authentication (Xác Thực Phiên)
**Cơ chế:**
1. User đăng nhập → Server tạo một Session Object lưu trên **RAM của Server** (hoặc Redis).
2. Server gửi về Client một Cookie chứa `Session ID` (một chuỗi ngẫu nhiên vô nghĩa).
3. Mỗi Request tiếp theo, Browser tự động gửi Cookie → Server tra cứu Session ID trong RAM → Biết user là ai.

```
[Đăng nhập]
Client → Server: POST /login { email, password }
Server → Client: Set-Cookie: sessionId=abc123xyz (Lưu ở RAM: abc123xyz → { userId: 1, role: 'ADMIN' })

[Request tiếp theo]
Client → Server: Cookie: sessionId=abc123xyz
Server: Tra RAM → "À, abc123xyz = User Admin" → Cho phép truy cập
```

**Ưu điểm:**
- Dễ thu hồi (Revoke): Xóa Session khỏi RAM → User bị đá văng ngay lập tức.
- Cookie `HttpOnly` → JavaScript không đọc được → Chống XSS.

**Nhược điểm khi Scale:**
- **Sticky Session Problem:** Khi hệ thống Scale lên 10 Server đứng sau Load Balancer:
  - User đăng nhập ở Server #1 → Session lưu ở RAM Server #1.
  - Request tiếp theo Load Balancer đẩy vào Server #5 → Server #5 không có Session → Đá văng User ra ngoài!
- **Giải pháp:** Dùng `Redis` làm Session Store tập trung (thay vì lưu RAM từng server). Nhưng lúc này mỗi Request đều phải query Redis → Tăng Latency (Độ trễ).
- **Tốn RAM server:** 1 triệu User online = 1 triệu Session Object ngốn RAM.

**Khi nào dùng:** Hệ thống Monolith truyền thống (PHP/Laravel, Ruby on Rails), nội bộ doanh nghiệp. KHÔNG PHÙ HỢP cho Microservices phân tán.

---

### 2.3 Token-based Authentication (JWT)
**Cơ chế:**
1. User đăng nhập → Server ký (Sign) một **JWT Token** chứa thông tin user bên trong nó.
2. Token được gửi về Client. Client lưu trữ và gửi kèm mỗi Request.
3. Server **KHÔNG CẦN** tra cứu Database/Redis. Nó chỉ cần verify chữ ký (Signature) của Token → Biết ngay user là ai.

```
[Đăng nhập]
Client → Server: POST /login { email, password }
Server: Ký JWT = { userId: 1, role: 'ADMIN', exp: 15min } + Secret Key
Server → Client: { accessToken: "eyJhbGciOiJIUzI1NiIs..." }

[Request tiếp theo]
Client → Server: Authorization: Bearer eyJhbGciOiJIUzI1NiIs...
Server: Verify chữ ký → Hợp lệ → Đọc payload → Biết userId=1, role=ADMIN
```

**Ưu điểm:**
- **Stateless:** Server không lưu trạng thái. 10 server, 100 server đều verify được Token mà không cần hỏi nhau.
- **Self-contained:** Token tự chứa thông tin (userId, role, email...) → Giảm query Database.
- **Cross-Service:** Trong Microservices, Service A phát Token, Service B, C, D đều verify được (nếu biết Secret Key).

**Nhược điểm:**
- **KHÔNG THỂ THU HỒI!** Một khi Token đã phát ra, nó sống sót cho đến khi hết hạn (Expiration). Nếu hacker đánh cắp Token, bạn bó tay chờ nó expired.
- **Giải pháp:** Kết hợp Redis Blacklist hoặc dùng cơ chế **Refresh Token Rotation** (Xoay vòng Token) như dự án chúng ta.

**Khi nào dùng:** API cho Mobile App, SPA (Single Page Application), Microservices. **ĐÂY LÀ CHUẨN MỰC HIỆN ĐẠI.**

---

### 2.4 API Key Authentication
**Cơ chế:** Server phát cho Client một chuỗi Key cố định (API Key). Client gửi kèm mỗi Request qua Header hoặc Query Param.

```
Client → Server: X-API-Key: sk_live_abc123xyz
```

**Ưu điểm:**
- Đơn giản, dễ tích hợp cho Third-party (Đối tác bên thứ 3).

**Nhược điểm:**
- API Key thường **không hết hạn** → Lộ 1 lần = Lộ vĩnh viễn.
- Không mang thông tin User → Không biết ai đang gọi API, chỉ biết ứng dụng nào đang gọi.

**Khi nào dùng:** Tích hợp Payment Gateway (Stripe, VNPay), Google Maps API, SendGrid. Dùng để xác thực **Ứng dụng**, KHÔNG phải xác thực **User**.

---

### 2.5 Multi-Factor Authentication (MFA / 2FA)
**Cơ chế:** Yêu cầu User chứng minh danh tính qua **2+ yếu tố khác nhau**:
1. **Something you KNOW** (Thứ bạn biết): Mật khẩu, PIN.
2. **Something you HAVE** (Thứ bạn có): Điện thoại (OTP), USB Security Key (YubiKey).
3. **Something you ARE** (Thứ bạn là): Vân tay, Face ID.

**Ví dụ thực tế:** Đăng nhập ngân hàng Vietcombank → Nhập mật khẩu (yếu tố 1) → Nhập OTP gửi về điện thoại (yếu tố 2).

**Lưu ý Expert:**
- SMS OTP đang bị coi là **KHÔNG AN TOÀN** vì tấn công SIM Swap (Hacker lừa nhà mạng đổi SIM sang số của hắn).
- Xu hướng 2026: Dùng **TOTP** (Time-based OTP) qua app Google Authenticator hoặc **Passkeys/WebAuthn** (Xác thực sinh trắc học qua thiết bị).

---

## 3. JWT Deep Dive

### 3.1 Cấu trúc JWT (3 phần, ngăn cách bằng dấu chấm)
```
eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOjEsInJvbGUiOiJBRE1JTiJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c
|_____ HEADER ______|.___________ PAYLOAD ___________|._________ SIGNATURE ________|
```

- **Header:** Thuật toán ký (HS256, RS256) + Loại token (JWT).
- **Payload:** Dữ liệu (userId, role, email, thời gian hết hạn `exp`). **KHÔNG ĐƯỢC** chứa mật khẩu hoặc dữ liệu nhạy cảm! Payload chỉ encode Base64, ai cũng decode được!
- **Signature:** `HMACSHA256(header + "." + payload, secretKey)`. Đây là "con dấu chống giả mạo". Nếu hacker sửa bất kỳ ký tự nào trong Header/Payload, Signature sẽ lệch → Server phát hiện ngay.

### 3.2 Access Token vs Refresh Token (Cặp đôi hoàn cảnh)

| | Access Token | Refresh Token |
|---|---|---|
| **Mục đích** | Xác thực mỗi API Request | Xin cấp Access Token mới |
| **Thời gian sống** | Ngắn (15 phút) | Dài (7 ngày) |
| **Nơi lưu trữ** | Memory (biến JS) hoặc Cookie | Cookie `HttpOnly` hoặc Redis |
| **Khi bị đánh cắp** | Hacker chỉ "sống" được 15 phút | Phải xóa khỏi Redis → Vô hiệu hóa |

### 3.3 Refresh Token Rotation (Xoay vòng Token) — CƠ CHẾ CỦA DỰ ÁN CHÚNG TA
```
Lần 1: User đăng nhập → Nhận Access_v1 + Refresh_v1 (Lưu Refresh_v1 vào Redis)
Lần 2: Access_v1 hết hạn → Gửi Refresh_v1 → Server kiểm tra Redis → Hợp lệ
        → Phát Access_v2 + Refresh_v2 mới
        → XÓA Refresh_v1 khỏi Redis (Vô hiệu hóa vĩnh viễn)
        → Lưu Refresh_v2 vào Redis
Lần 3: Nếu hacker dùng Refresh_v1 cũ → Redis không tìm thấy → BÁO ĐỘNG!
        → Xóa TẤT CẢ Refresh Token của User → Ép User đăng nhập lại trên mọi thiết bị
```

**Tại sao phải Rotation?** Nếu không xoay vòng, hacker đánh cắp được Refresh Token thì "sống khỏe" 7 ngày. Với Rotation, mỗi lần dùng Refresh Token là "đốt cháy" nó, hacker chỉ còn cái xác vô dụng.

---

## 4. OAuth 2.0 Deep Dive

### 4.1 Các vai diễn (Roles)
- **Resource Owner:** Người dùng (Bạn — chủ sở hữu dữ liệu).
- **Client:** Ứng dụng muốn truy cập dữ liệu của bạn (Tiki, Shopee).
- **Authorization Server:** Nơi phát Token (Google, Facebook).
- **Resource Server:** Nơi chứa dữ liệu (Google API, Facebook Graph API).

### 4.2 Authorization Code Flow (Luồng phổ biến nhất)
```
1. User bấm "Đăng nhập bằng Google" trên Tiki
2. Tiki chuyển hướng User sang Google: 
   → https://accounts.google.com/authorize?client_id=TIKI&scope=email,profile&redirect_uri=https://tiki.vn/callback
3. User nhập mật khẩu Google (Tiki KHÔNG BAO GIỜ thấy mật khẩu này)
4. Google hỏi User: "Cho phép Tiki đọc email và tên bạn không?" → User bấm "Cho phép"
5. Google redirect về Tiki kèm Authorization Code:
   → https://tiki.vn/callback?code=AUTH_CODE_XYZ
6. Tiki (Server-side) dùng Auth Code + Client Secret gọi Google để đổi lấy Access Token
7. Tiki dùng Access Token gọi Google API lấy thông tin User (email, tên)
8. Tiki tạo tài khoản nội bộ cho User, phát JWT riêng của Tiki
```

### 4.3 Các Grant Types khác
- **Client Credentials:** Server ↔ Server (Không có User, ví dụ: Cronjob gọi API).
- **Device Code:** Smart TV, IoT (Thiết bị không có trình duyệt).
- **PKCE (Proof Key for Code Exchange):** Dùng cho Mobile App và SPA (Thay thế Implicit Flow đã bị khai tử vì bảo mật kém).

---

## 5. SSO (Single Sign-On)

### 5.1 Cơ chế
SSO **KHÔNG PHẢI** một giao thức (Protocol). Nó là một **Khái niệm kiến trúc** (Architectural concept). Dưới bụng nó có thể dùng:
- **SAML 2.0** (Security Assertion Markup Language): Chuẩn cũ, dùng XML, phổ biến trong doanh nghiệp lớn (Microsoft Entra ID, Okta).
- **OpenID Connect (OIDC):** Chuẩn mới, xây trên nền OAuth 2.0, dùng JSON/JWT, nhẹ nhàng hơn SAML.

### 5.2 Luồng SSO với OIDC
```
1. User mở app1.company.com → Chưa đăng nhập → Redirect sang Identity Provider (IdP)
2. User đăng nhập ở IdP (1 lần duy nhất)
3. IdP redirect về app1 kèm Token → User vào được app1
4. User mở app2.company.com → Chưa đăng nhập → Redirect sang IdP
5. IdP: "À, ông này vừa đăng nhập rồi" → Redirect ngay về app2 kèm Token (KHÔNG hỏi mật khẩu lần 2)
6. User vào được app2 mà KHÔNG cần gõ lại mật khẩu
```

---

## 6. So Sánh Tổng Hợp

| Tiêu chí | Session | JWT | OAuth 2.0 | API Key |
|---|---|---|---|---|
| **Stateless** | ❌ (Lưu RAM) | ✅ | ✅ | ✅ |
| **Scale ngang** | ❌ (Sticky Session) | ✅ | ✅ | ✅ |
| **Thu hồi tức thì** | ✅ (Xóa Session) | ❌ (Phải dùng Blacklist) | ✅ | ❌ |
| **Cross-domain** | ❌ (Cookie same-site) | ✅ (Header) | ✅ | ✅ |
| **Chứa thông tin User** | ❌ (Chỉ có Session ID) | ✅ (Self-contained) | ✅ | ❌ |
| **Phù hợp** | Monolith | API/Microservices | Third-party login | Machine-to-Machine |

---

## 7. Lựa Chọn Cho Dự Án Flash Sale

**Chiến lược: JWT + Redis + Cookie (HttpOnly)**

Lý do:
1. **JWT** → Stateless, Scale ngang dễ dàng khi Flash Sale bùng nổ 100.000 request/giây.
2. **Redis** → Lưu Refresh Token + Blacklist để thu hồi Token khi cần (User đổi mật khẩu, bị hack).
3. **Cookie HttpOnly** → Chống XSS (JavaScript không đọc được Token). Tương thích SSR của Next.js.
4. **Token Rotation** → Giảm thiểu thiệt hại nếu Refresh Token bị đánh cắp.
5. **Không dùng localStorage** → Vì Next.js SSR không đọc được localStorage từ Server.

---

## 8. Các Lỗ Hổng Bảo Mật Phổ Biến (OWASP)

### 8.1 XSS (Cross-Site Scripting)
- **Tấn công:** Hacker chèn mã JavaScript độc vào website → Đánh cắp Token từ `localStorage`.
- **Phòng thủ:** Lưu Token trong Cookie `HttpOnly` (JS không đọc được) + Sanitize input.

### 8.2 CSRF (Cross-Site Request Forgery)
- **Tấn công:** Hacker dụ User click link giả → Browser tự động gửi Cookie → Server tưởng User hợp lệ.
- **Phòng thủ:** CSRF Token, SameSite Cookie, kiểm tra Origin/Referer header.

### 8.3 JWT Token Theft
- **Tấn công:** Đánh cắp Token qua XSS, Man-in-the-Middle, Log file.
- **Phòng thủ:** Access Token ngắn hạn (15 phút) + Refresh Token Rotation + HTTPS bắt buộc.

### 8.4 Brute Force (Dò mật khẩu)
- **Tấn công:** Bot tự động thử hàng triệu mật khẩu.
- **Phòng thủ:** Rate Limiting (Redis), Account Lockout sau 5 lần sai, CAPTCHA.

### 8.5 SQL Injection trong Auth
- **Tấn công:** `' OR 1=1 --` trong trường email → Bypass đăng nhập.
- **Phòng thủ:** Dùng Prisma ORM (Parameterized queries tự động) + ValidationPipe kiểm tra input.

---

> **Ghi nhớ của Senior:** Không có giải pháp Auth nào là "viên đạn bạc" (Silver Bullet). 
> Mọi quyết định đều là Trade-off. Hiểu rõ ưu nhược điểm của từng loại để chọn đúng công cụ cho đúng bài toán.
