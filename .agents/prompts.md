# 🎯 Thư Viện Prompt (Cheat Sheet)

Dưới đây là danh sách các câu lệnh (Prompt) "thần thánh" bạn có thể sử dụng hàng ngày khi mở dự án lên. Lưu lại ở đây để ngày mai chỉ cần Copy/Paste là AI hiểu ngay ý đồ của bạn!

## 1. Mở bài (Mở đầu ngày mới)
Khi vừa mở máy và lấy code về, hãy quăng ngay câu này cho AI để "đánh thức" nhân cách Người Hướng Dẫn:
> *"Chào bạn, hãy áp dụng Skill `senior-mentor`, đọc kỹ file `.agents/task-v2.md` và chúng ta bắt đầu tiếp tục với Phase 1 nhé!"*

## 2. Sang số (Yêu cầu viết code)
Bình thường AI sẽ không tự code mà chỉ gợi ý. Khi bạn đã hiểu logic, hoặc buồn ngủ, hoặc tốn quá nhiều thời gian và muốn AI làm giùm luôn:
> *"Tôi đã hiểu logic. Dữ liệu đầu vào của tôi là [...]. Từ bây giờ, hãy tạm thời bỏ qua rule không tự viết code và hãy code giúp tôi chức năng này, cập nhật thẳng vào file luôn!"*

## 3. Xin ý kiến Kiến trúc sư (Review & Optimize)
Khi vừa thiết kế xong một Model Database, một Flow chức năng, hãy mời "Ông trùm Database" ra soi lỗi:
> *"Sử dụng skill `prisma-architect`, hãy đánh giá thiết kế database ở bảng `Product` và `Inventory` của tôi. Theo góc nhìn Multi-vendor, thiết kế này có rủi ro gì ở khâu locking không?"*

## 4. Dọn lỗi Security (Review Bảo mật)
Trước khi đưa code lên Production hoặc khi viết xong các API quan trọng (Login/Cart/Checkout):
> *"Triệu hồi skill `nestjs-security`, hãy review toàn bộ các endpoints trong controller `Order` xem tôi có bỏ quên Guard Auth nào hoặc có rủi ro N+1 Webhook IDOR nào không?"*

## 5. Chạy lệnh tự động (Sử dụng Workflow)
Khi chán gõ lệnh Terminal:
> *"Đọc và chạy workflow `setup-local.md` để khởi động Database bằng Docker cho tôi."*

## 6. Sửa lỗi kinh điển (Khi màn hình báo đỏ lòm)
Hãy để AI dẫn lối thay vì giải thẳng bài:
> *"Tôi bị lỗi này ở dòng [X]. Bạn đừng giải luôn, hãy giải thích nguyên nhân tại sao lỗi và đưa ra 2 hướng khắc phục để tôi tự chọn nhé."*
