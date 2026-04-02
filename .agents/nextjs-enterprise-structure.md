# Cấu trúc thư mục Next.js TypeScript — Enterprise Scale

> Ba quy tắc vàng:
> 1. `modules/` là đơn vị độc lập tuyệt đối — thêm module mới = thêm 1 thư mục, không đụng gì khác
> 2. Chiều phụ thuộc một chiều: `app/` → `modules/` → `shared/` → `lib/`
> 3. `app/` chỉ là routing, không chứa business logic

---

## Toàn bộ cây thư mục

```
src/
├── app/                              # Next.js App Router — chỉ routing, không có business logic
│   ├── (auth)/                       # Route group — không ảnh hưởng URL
│   │   ├── login/
│   │   │   └── page.tsx
│   │   ├── register/
│   │   │   └── page.tsx
│   │   └── layout.tsx                # Layout riêng cho auth group
│   │
│   ├── (dashboard)/                  # Route group dashboard
│   │   ├── layout.tsx                # Sidebar layout chung
│   │   ├── page.tsx
│   │   └── settings/
│   │       └── page.tsx
│   │
│   ├── api/                          # API Routes — thin wrapper, logic nằm trong modules/*/services/
│   │   └── v1/
│   │       └── users/
│   │           └── route.ts
│   │
│   ├── layout.tsx                    # Root layout — providers, fonts, metadata
│   ├── page.tsx
│   └── not-found.tsx
│
├── modules/                          # ⭐ TRÁI TIM của architecture
│   │                                 # Mỗi feature = 1 module độc lập, tự đóng gói hoàn toàn
│   │
│   ├── auth/
│   │   ├── components/               # Components chỉ dùng trong module này
│   │   │   ├── LoginForm.tsx
│   │   │   └── AuthGuard.tsx
│   │   ├── hooks/
│   │   │   ├── useAuth.ts
│   │   │   └── usePermission.ts
│   │   ├── services/                 # API calls, business logic — không gọi fetch trong component
│   │   │   ├── auth.service.ts
│   │   │   └── token.service.ts
│   │   ├── stores/                   # Zustand / Jotai — chỉ state của module này
│   │   │   └── auth.store.ts
│   │   ├── schemas/                  # Zod schemas — dùng chung cho form và API validation
│   │   │   └── auth.schema.ts
│   │   ├── types/
│   │   │   └── auth.types.ts
│   │   └── index.ts                  # 🔑 Public API — ngoài module chỉ import từ đây
│   │
│   ├── users/
│   │   ├── components/
│   │   ├── hooks/
│   │   ├── services/
│   │   ├── stores/
│   │   ├── schemas/
│   │   ├── types/
│   │   └── index.ts
│   │
│   ├── reports/
│   │   ├── components/
│   │   ├── hooks/
│   │   ├── services/
│   │   ├── types/
│   │   └── index.ts
│   │
│   └── ...                           # Thêm bao nhiêu module cũng được — cấu trúc không thay đổi
│
├── shared/                           # Code dùng chung — KHÔNG import từ modules/
│   │
│   ├── components/
│   │   ├── ui/                       # Base UI components (shadcn/ui hoặc custom)
│   │   │   ├── Button.tsx
│   │   │   ├── Input.tsx
│   │   │   ├── Modal.tsx
│   │   │   ├── DataTable.tsx
│   │   │   └── index.ts
│   │   ├── layout/                   # Sidebar, Header, Footer, PageWrapper
│   │   │   ├── Sidebar.tsx
│   │   │   ├── Header.tsx
│   │   │   └── index.ts
│   │   └── forms/                    # FormField, FormError, react-hook-form wrappers
│   │       ├── FormField.tsx
│   │       └── index.ts
│   │
│   ├── hooks/                        # Hooks không thuộc về module cụ thể nào
│   │   ├── useDebounce.ts
│   │   ├── useMediaQuery.ts
│   │   └── useLocalStorage.ts
│   │
│   ├── lib/                          # Pure utilities — không có React dependency
│   │   ├── api/                      # Axios/fetch wrapper, interceptors, error handling
│   │   │   ├── client.ts
│   │   │   └── interceptors.ts
│   │   └── utils/
│   │       ├── formatters.ts
│   │       └── helpers.ts
│   │
│   ├── stores/                       # Global state: theme, notifications, app-level UI
│   │   ├── app.store.ts
│   │   └── ui.store.ts
│   │
│   ├── types/                        # Global TypeScript types
│   │   ├── global.types.ts           # ApiResponse<T>, Pagination, etc.
│   │   └── api.types.ts
│   │
│   └── constants/
│       ├── routes.constants.ts
│       └── query-keys.ts             # React Query keys — tập trung để tránh typo
│
├── config/                           # Cấu hình toàn app
│   ├── env.ts                        # Parse & validate ENV với Zod — không dùng process.env trực tiếp
│   ├── site.ts                       # Metadata, site name, description
│   ├── routes.ts                     # Typed route constants: ROUTES.DASHBOARD thay vì '/dashboard'
│   └── i18n.ts
│
└── styles/
    ├── globals.css
    └── themes/
        ├── light.css
        └── dark.css

public/
├── images/
└── fonts/

tests/                                # Chỉ e2e/integration — unit tests colocate trong module
└── e2e/
    └── auth.spec.ts

# Root files
next.config.ts
tsconfig.json
tailwind.config.ts
.env.example
eslint.config.js
```

---

## Quy tắc chi tiết

### 1. Module — Public API qua `index.ts`

Ngoài module **chỉ được import từ `index.ts`**, không import thẳng vào file bên trong:

```ts
// ✅ Đúng
import { useAuth, AuthGuard } from '@/modules/auth'

// ❌ Sai — vi phạm encapsulation
import { useAuth } from '@/modules/auth/hooks/useAuth'
```

`index.ts` export có chọn lọc — quyết định cái gì là public, cái gì là internal:

```ts
// modules/auth/index.ts
export { AuthGuard } from './components/AuthGuard'
export { useAuth } from './hooks/useAuth'
export { usePermission } from './hooks/usePermission'
export type { User, AuthState } from './types/auth.types'
// Không export LoginForm — internal only
```

---

### 2. Chiều phụ thuộc — một chiều duy nhất

```
app/ → modules/ → shared/ → lib/
```

| Layer | Được import từ | Không được import từ |
|---|---|---|
| `app/` | `modules/`, `shared/`, `config/` | — |
| `modules/` | `shared/`, `config/` | `app/`, module khác* |
| `shared/` | `config/` | `modules/`, `app/` |
| `config/` | (không import nội bộ) | — |

> \* Module giao tiếp với nhau qua shared store hoặc event bus, không import trực tiếp.

Enforce bằng ESLint:

```js
// eslint.config.js
rules: {
  'no-restricted-imports': ['error', {
    patterns: [
      { group: ['@/modules/*/*/*'], message: 'Import qua index.ts của module' },
      { group: ['../../../modules'], message: 'shared/ không được import modules/' },
    ]
  }]
}
```

---

### 3. `tsconfig.json` — Path aliases

```json
{
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "@/modules/*":  ["./src/modules/*"],
      "@/shared/*":   ["./src/shared/*"],
      "@/config/*":   ["./src/config/*"],
      "@/styles/*":   ["./src/styles/*"]
    }
  }
}
```

---

### 4. ENV validation với Zod

```ts
// config/env.ts
import { z } from 'zod'

const schema = z.object({
  NEXT_PUBLIC_API_URL: z.string().url(),
  DATABASE_URL: z.string(),
  NEXTAUTH_SECRET: z.string().min(32),
})

export const env = schema.parse(process.env)
// Dùng: import { env } from '@/config/env' — không dùng process.env trực tiếp
```

---

### 5. Typed routes

```ts
// config/routes.ts
export const ROUTES = {
  HOME: '/',
  AUTH: {
    LOGIN: '/login',
    REGISTER: '/register',
  },
  DASHBOARD: {
    ROOT: '/dashboard',
    SETTINGS: '/dashboard/settings',
  },
} as const
```

---

### 6. API service pattern

```ts
// modules/users/services/users.service.ts
import { apiClient } from '@/shared/lib/api/client'
import type { User } from '../types/users.types'

export const usersService = {
  getAll: () => apiClient.get<User[]>('/v1/users'),
  getById: (id: string) => apiClient.get<User>(`/v1/users/${id}`),
  create: (data: CreateUserDto) => apiClient.post<User>('/v1/users', data),
}
```

---

### 7. React Query keys — tập trung

```ts
// shared/constants/query-keys.ts
export const queryKeys = {
  users: {
    all: ['users'] as const,
    detail: (id: string) => ['users', id] as const,
    list: (filters: UserFilters) => ['users', 'list', filters] as const,
  },
  auth: {
    me: ['auth', 'me'] as const,
  },
}
```

---