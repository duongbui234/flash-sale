---
description: Append entry cho phase vừa xong vào .agents/progress-log.md
argument-hint: <phase-id, vd: 4.2>
allowed-tools: Read, Edit, Bash, Grep
---

Mục tiêu: append 1 entry gọn vào **đầu** (ngay dưới H1) file `.agents/progress-log.md` cho phase vừa hoàn thành.

Quy trình:

1. Đọc `.agents/progress-log.md` để lấy format template ở cuối file.
2. Lấy các dữ kiện:
   - **Ngày hôm nay**: `date +%Y-%m-%d`
   - **Commits gần đây liên quan phase $ARGUMENTS**: `git log --oneline --since="7 days ago" | grep -i "phase $ARGUMENTS\|\b$ARGUMENTS\b"` (fallback: list 5 commit gần nhất nếu grep rỗng)
   - **File thay đổi trong các commit này**: `git show --stat <hash>` hoặc `git diff --stat <first-hash>~1..HEAD`
3. Đọc trong `.agents/task-v2.md` section phase `$ARGUMENTS` để lấy list deliverables đã tick `[x]`.
4. Soạn entry theo template:
   - **Key deliverables**: 1-2 câu tóm lại đã build gì (kết hợp từ task-v2 + commit subject)
   - **Critical files**: top 3-5 file chính (từ git diff --stat, loại bỏ test + lock file)
   - **Architectural decisions**: list 2-4 quyết định thiết kế (nhìn code: pattern mới, DB schema change, policy enforcement). Nếu không rõ, hỏi user.
   - **Gotchas** (optional): pitfall phát hiện trong phase (từ conversation gần đây hoặc commit body)
   - **Commit**: hash + subject commit chính của phase
5. Insert entry mới ngay **sau dòng `---` đầu tiên** (dưới H1 + note), đẩy entry cũ xuống. Dùng Edit với `old_string` = entry gần nhất hiện tại, `new_string` = entry mới + entry cũ.
6. In ra entry đã thêm để user verify.

Lưu ý:
- Giữ entry ngắn (< 15 dòng). Nếu bạn định viết > 20 dòng: cắt ngắn.
- Tiếng Việt có dấu.
- KHÔNG tick task trong `task-v2.md` (việc đó user tự làm hoặc dùng flow khác).
- Nếu phase `$ARGUMENTS` chưa có commit nào → báo user "phase này chưa có commit, chưa đủ dữ kiện log".
