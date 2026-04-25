---
description: Grep codebase tìm float operations quanh Money fields — flag risk lẫn IEEE 754 vào Decimal money
allowed-tools: Bash, Grep, Read
---

Mục tiêu: enforce Money policy của project (`Decimal(19,4)` integer-cents-like, KHÔNG float). Quét code tìm pattern dùng Number/parseFloat/coercion lên field tiền.

Bước 1: Define Money-related identifiers.
- Common names: `price`, `subTotal`, `totalPrice`, `shippingFee`, `discount`, `amount`, `lineTotal`, `originalPrice`, `couponValue`, `currencyAmount`.
- Sub-string match cho safety: `Price`, `Total`, `Fee`, `Discount`, `Amount`.

Bước 2: Define risky float patterns.

```regex
\bNumber\s*\(           # Number(x) coercion
parseFloat\s*\(         # parseFloat(x)
parseInt\s*\(           # parseInt(price) — also bad, loses precision
\bas\s+number\b         # `x as number` cast
\+\s*new Date           # numeric coercion of dates near money
=\s*\+                  # = +x (unary + coercion)
\.toFixed\s*\(          # .toFixed() — cần verify đầu vào là Decimal hay number
Math\.(round|floor|ceil)\s*\(  # Math.round on price
```

Bước 3: Strategy quét.

Quét backend src + frontend src:
```bash
# 1. Tìm dòng có pattern risky
grep -rn -E "(Number\s*\(|parseFloat|parseInt|as number|\.toFixed|Math\.(round|floor|ceil))" \
  backend/src/ frontend/src/ --include='*.ts' --include='*.tsx' \
  | grep -iE "(price|total|fee|discount|amount|subtotal)"

# 2. Loại trừ false positives đã verify safe (whitelist):
# - "version: number" — không phải Money
# - "quantity: number" — int, không phải Money
# - prisma generated files (backend/src/generated/)
```

Bước 4: Phân loại findings.

**🔴 CRITICAL (likely bug)**:
- `Number(price)`, `parseFloat(totalPrice)`, `+price` near assignment to Decimal field
- `Math.round(amount * 100) / 100` — classic float rounding, KHÔNG safe cho money
- Compare equality with `===` between Decimals (silent bug — references not values)

**🟡 WARNING (cần verify)**:
- `.toFixed(N)` không có context (có thể đang trên Decimal đã đúng, hoặc trên number gắt)
- `as number` cast (có thể DTO type, có thể bug)
- Math operations between `Decimal` và number primitive

**🟢 INFO**:
- File có dùng `Prisma.Decimal` (good — likely correct)
- File import từ `decimal.js` directly

Bước 5: Output report.

```
Quét Money policy compliance trong codebase

🔴 CRITICAL (3):
  backend/src/modules/payment/payment.service.ts:42
    > const total = Number(order.totalPrice) + 1000;
    Risk: Number() coerces Decimal → float → precision loss
    Fix: order.totalPrice.plus(new Prisma.Decimal(1000))

🟡 WARNING (5):
  frontend/src/components/CartTotal.tsx:18
    > {item.price.toFixed(4)}
    OK if item.price là Prisma.Decimal-string. Cần verify type.

🟢 INFO:
  Files dùng Prisma.Decimal đúng cách: 12
  Files có Money operations: 18
  Coverage: 12/18 = 66%
```

Bước 6: Khuyến nghị fix.

- Mỗi CRITICAL: đề xuất concrete fix (vd thay `Number(x)` bằng method `.plus()` của Decimal).
- Mỗi WARNING: hỏi clarify.

Lưu ý:
- KHÔNG auto-fix code — chỉ report. User decide.
- Loại trừ `backend/src/generated/` (Prisma generated) khỏi grep.
- Loại trừ `*.test.ts`, `*.spec.ts` (test có thể intentional dùng number để construct cases).
- Tiếng Việt có dấu trong report header và recommendations.
