---
description: Scaffold 1 NestJS module mới (service + controller + module + dto folder) trong backend/src/modules/
argument-hint: <module-name, kebab-case, vd: order, payment, notification>
allowed-tools: Read, Write, Edit, Bash, Grep
---

Mục tiêu: scaffold module NestJS mới theo pattern dự án.

Bước 1: Validate input.
- `$ARGUMENTS` phải là kebab-case (chỉ chữ thường + dấu `-`), không rỗng.
- Folder `backend/src/modules/$ARGUMENTS/` chưa tồn tại. Nếu đã có → DỪNG, báo user.
- PascalCase = `$ARGUMENTS` chuyển: `order` → `Order`, `seller-application` → `SellerApplication`. Dùng để gen class name.

Bước 2: Tạo 4 file với scaffold tối thiểu, đúng style codebase (xem ProductModule làm template):

**`backend/src/modules/$ARGUMENTS/$ARGUMENTS.service.ts`**:
```ts
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { AuditService } from 'src/core/audit/audit.service';

@Injectable()
export class <PascalCase>Service {
    private readonly logger = new Logger(<PascalCase>Service.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly audit: AuditService,
    ) {}
}
```

**`backend/src/modules/$ARGUMENTS/$ARGUMENTS.controller.ts`**:
```ts
import { Controller } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { <PascalCase>Service } from './$ARGUMENTS.service';

@ApiTags('<PascalCase>')
@Controller('<lowercase-plural-or-noun>')
@ApiBearerAuth()
export class <PascalCase>Controller {
    constructor(private readonly <camelCase>Service: <PascalCase>Service) {}
}
```

**`backend/src/modules/$ARGUMENTS/$ARGUMENTS.module.ts`**:
```ts
import { Module } from '@nestjs/common';
import { <PascalCase>Service } from './$ARGUMENTS.service';
import { <PascalCase>Controller } from './$ARGUMENTS.controller';

@Module({
    controllers: [<PascalCase>Controller],
    providers: [<PascalCase>Service],
    exports: [<PascalCase>Service],
})
export class <PascalCase>Module {}
```

**`backend/src/modules/$ARGUMENTS/dto/.gitkeep`**: file rỗng để giữ thư mục trong git.

Bước 3: Register module vào `backend/src/app.module.ts`.
- Thêm import statement: `import { <PascalCase>Module } from './modules/$ARGUMENTS/$ARGUMENTS.module';`
- Thêm `<PascalCase>Module` vào array `imports` (vị trí gần các Module khác cùng cấp domain — vd Cart/Checkout đứng cạnh).

Bước 4: Báo user tóm tắt.
- List 4 file đã tạo + 1 file modified.
- Nhắc user: "Sau khi gõ business logic, cần thêm permission keys vào `packages/shared-types/src/permissions.ts` nếu module có endpoint mutation."
- KHÔNG tự gọi `prisma migrate`, KHÔNG sửa schema, KHÔNG add permission — đó là decisions thuộc về user.

Lưu ý:
- Tiếng Việt có dấu trong message với user.
- Code/comment trong file scaffold viết tiếng Anh.
- Dùng spaces 4 (đồng bộ codebase).
