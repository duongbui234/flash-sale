---
description: Review diff theo 5 AGENTS.md rules
argument-hint: [base-ref, default HEAD~1]
allowed-tools: Bash, Read, Grep
---

Review diff giữa $ARGUMENTS (default `HEAD~1`) và working tree theo 5 rule trong AGENTS.md:

1. **SOLID**: Class có >1 responsibility? Injection qua constructor, không `new()`?
2. **Money policy**: Field tiền dùng `Float/Number` thay vì `Decimal/Integer cents`?
3. **Logging**: Có `console.log` (phải dùng `this.logger.log()`)? Có log `password/token/email raw`?
4. **PII leak**: `Email/phone/CMND` log raw → phải mask.
5. **Error handling**: `throw new Error(...)` generic → phải dùng custom exception class.

Chạy `git diff ${ARGUMENTS:-HEAD~1}` rồi phân tích. Output:
- PASS/FAIL cho từng rule
- File:line của mỗi vi phạm
- Gợi ý fix (KHÔNG tự fix, chỉ report)
