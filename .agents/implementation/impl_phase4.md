# Phase 4: Seller Onboarding & Approval Flow

## Tại sao Phase này quan trọng?

Seller Onboarding là **cửa ngõ kinh doanh** của platform. Làm sai ở đây ảnh hưởng trực tiếp đến doanh thu:

**Business consequences nếu implement sai:**
- Không có approval flow → bot/scammer tự đăng ký bán hàng → platform mất uy tín
- Không atomic → seller profile tạo xong nhưng role chưa được cấp → seller không login được → support ticket tăng
- Không idempotent → submit form 2 lần → 2 seller profile → data conflict
- Không có state machine → seller nhảy thẳng từ PENDING sang ACTIVE mà không qua review → bypass compliance

**Thực tế từ các platform lớn:**
- Shopee/Lazada: Seller onboarding average 3-5 ngày review (KYC + document verification)
- Amazon: Seller account có thể bị suspend bất cứ lúc nào nếu vi phạm policy → cần clear state machine
- Stripe Connect: Custom account onboarding dùng multi-step flow với webhook để notify khi complete

**Kỹ thuật core cần master:**
1. **State Machine** — Seller application đi qua các trạng thái rõ ràng, không nhảy lung tung
2. **Atomic Transaction** — Profile tạo + Role assign phải xảy ra cùng nhau hoặc không xảy ra
3. **Approval Workflow** — Admin review với reason, audit trail đầy đủ
4. **Event-driven state change** — Khi approved, trigger downstream actions (send email, create shop, etc.)

Phase này cover 4 chủ đề:
1. **Seller Application State Machine** — FSM với valid transitions
2. **Atomic Profile Creation** — Prisma transaction đảm bảo consistency
3. **Admin Approval Flow** — Review workflow với audit
4. **Post-approval Side Effects** — Event-driven downstream actions

---

## 1. Seller Application State Machine

### WHY — Tại sao cần State Machine?

**Không có State Machine:**
```typescript
// ❌ Chaos — bất kỳ đâu cũng có thể update status
sellerService.approve(id);    // ProductController gọi được
adminService.approve(id);     // OK
someOtherService.approve(id); // Cũng OK??? Bug!

// Seller REJECTED lại được APPROVED mà không qua review lại
// Seller ACTIVE bị set về PENDING (downgrade không có reason)
// Race condition: 2 admin approve cùng lúc → double-fire side effects
```

**Với State Machine:**
```
Transitions được định nghĩa rõ ràng:
PENDING_REVIEW → UNDER_REVIEW   (admin bắt đầu review)
UNDER_REVIEW   → APPROVED       (admin approve)
UNDER_REVIEW   → REJECTED       (admin reject, cần reason)
REJECTED       → PENDING_REVIEW (seller resubmit với info mới)
APPROVED       → SUSPENDED      (vi phạm policy)
SUSPENDED      → APPROVED       (appeal thành công)

Invalid transition → throw exception ngay:
PENDING_REVIEW → APPROVED       → ❌ InvalidTransitionException
APPROVED       → PENDING_REVIEW → ❌ InvalidTransitionException
```

**FSM (Finite State Machine) pattern:**
- Mỗi state có set transitions hợp lệ
- Transition có thể có guard condition (chỉ admin mới trigger được APPROVED)
- Transition có thể có side effects (send email khi APPROVED)

### HOW — Implement State Machine

**Bước 1: Define States và Transitions**

```typescript
// src/modules/seller/seller-application.states.ts

export enum SellerApplicationStatus {
  /** Mới submit, chờ admin bắt đầu review */
  PENDING_REVIEW = 'PENDING_REVIEW',

  /** Admin đang review */
  UNDER_REVIEW = 'UNDER_REVIEW',

  /** Approved — seller có thể bán hàng */
  APPROVED = 'APPROVED',

  /** Rejected — seller cần resubmit */
  REJECTED = 'REJECTED',

  /** Suspended — vi phạm policy, tạm dừng hoạt động */
  SUSPENDED = 'SUSPENDED',
}

export enum SellerApplicationEvent {
  /** Admin bắt đầu review application */
  START_REVIEW = 'START_REVIEW',

  /** Admin approve */
  APPROVE = 'APPROVE',

  /** Admin reject (require reason) */
  REJECT = 'REJECT',

  /** Seller resubmit sau khi bị reject */
  RESUBMIT = 'RESUBMIT',

  /** Admin suspend seller */
  SUSPEND = 'SUSPEND',

  /** Admin unsuspend seller (appeal success) */
  UNSUSPEND = 'UNSUSPEND',
}

export interface TransitionConfig {
  from: SellerApplicationStatus;
  event: SellerApplicationEvent;
  to: SellerApplicationStatus;

  /** Guard: điều kiện để transition được phép */
  guard?: (context: TransitionContext) => boolean;

  /** Side effect sau khi transition thành công */
  onSuccess?: string[]; // Event names để emit
}

export interface TransitionContext {
  actorRole: string;
  reason?: string;
}

/**
 * Transition table — source of truth cho FSM
 * Thêm transition mới chỉ cần thêm vào đây
 */
export const SELLER_APPLICATION_TRANSITIONS: TransitionConfig[] = [
  {
    from: SellerApplicationStatus.PENDING_REVIEW,
    event: SellerApplicationEvent.START_REVIEW,
    to: SellerApplicationStatus.UNDER_REVIEW,
    guard: (ctx) => ['ADMIN', 'MODERATOR'].includes(ctx.actorRole),
    onSuccess: ['seller.review.started'],
  },
  {
    from: SellerApplicationStatus.UNDER_REVIEW,
    event: SellerApplicationEvent.APPROVE,
    to: SellerApplicationStatus.APPROVED,
    guard: (ctx) => ctx.actorRole === 'ADMIN',
    onSuccess: ['seller.approved'], // Trigger email + role upgrade
  },
  {
    from: SellerApplicationStatus.UNDER_REVIEW,
    event: SellerApplicationEvent.REJECT,
    to: SellerApplicationStatus.REJECTED,
    guard: (ctx) => ['ADMIN', 'MODERATOR'].includes(ctx.actorRole) && !!ctx.reason,
    onSuccess: ['seller.rejected'],
  },
  {
    from: SellerApplicationStatus.REJECTED,
    event: SellerApplicationEvent.RESUBMIT,
    to: SellerApplicationStatus.PENDING_REVIEW,
    guard: (ctx) => ctx.actorRole === 'SELLER' || ctx.actorRole === 'BUYER',
    onSuccess: ['seller.resubmitted'],
  },
  {
    from: SellerApplicationStatus.APPROVED,
    event: SellerApplicationEvent.SUSPEND,
    to: SellerApplicationStatus.SUSPENDED,
    guard: (ctx) => ctx.actorRole === 'ADMIN' && !!ctx.reason,
    onSuccess: ['seller.suspended'],
  },
  {
    from: SellerApplicationStatus.SUSPENDED,
    event: SellerApplicationEvent.UNSUSPEND,
    to: SellerApplicationStatus.APPROVED,
    guard: (ctx) => ctx.actorRole === 'ADMIN',
    onSuccess: ['seller.unsuspended'],
  },
];
```

**Bước 2: State Machine Service**

```typescript
// src/modules/seller/seller-application.fsm.ts
import { Injectable } from '@nestjs/common';
import {
  SellerApplicationStatus,
  SellerApplicationEvent,
  TransitionContext,
  SELLER_APPLICATION_TRANSITIONS,
  TransitionConfig,
} from './seller-application.states';

export class InvalidTransitionException extends Error {
  constructor(
    from: SellerApplicationStatus,
    event: SellerApplicationEvent,
    reason?: string,
  ) {
    super(
      `Invalid transition: cannot apply event '${event}' to status '${from}'` +
      (reason ? `. Reason: ${reason}` : ''),
    );
    this.name = 'InvalidTransitionException';
  }
}

export interface TransitionResult {
  previousStatus: SellerApplicationStatus;
  newStatus: SellerApplicationStatus;
  eventsToEmit: string[];
}

@Injectable()
export class SellerApplicationFSM {
  /**
   * Attempt transition và return result
   * Không có side effects — caller chịu trách nhiệm emit events
   *
   * @throws InvalidTransitionException nếu transition không hợp lệ
   * @throws Error nếu guard condition fail
   */
  transition(
    currentStatus: SellerApplicationStatus,
    event: SellerApplicationEvent,
    context: TransitionContext,
  ): TransitionResult {
    // Tìm transition config khớp với from + event
    const config = SELLER_APPLICATION_TRANSITIONS.find(
      (t) => t.from === currentStatus && t.event === event,
    );

    // Không có transition nào match → invalid
    if (!config) {
      throw new InvalidTransitionException(currentStatus, event);
    }

    // Evaluate guard condition
    if (config.guard && !config.guard(context)) {
      throw new InvalidTransitionException(
        currentStatus,
        event,
        `Guard condition failed. Actor role: ${context.actorRole}`,
      );
    }

    return {
      previousStatus: currentStatus,
      newStatus: config.to,
      eventsToEmit: config.onSuccess ?? [],
    };
  }

  /**
   * Check xem transition có valid không (không throw)
   */
  canTransition(
    currentStatus: SellerApplicationStatus,
    event: SellerApplicationEvent,
    context: TransitionContext,
  ): boolean {
    try {
      this.transition(currentStatus, event, context);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Lấy tất cả transitions có thể từ status hiện tại
   */
  getAvailableTransitions(
    currentStatus: SellerApplicationStatus,
  ): TransitionConfig[] {
    return SELLER_APPLICATION_TRANSITIONS.filter(
      (t) => t.from === currentStatus,
    );
  }
}
```

### ⚠️ PITFALLS — State Machine

**PITFALL 1: Update status trực tiếp mà không qua FSM**

```typescript
// ❌ WRONG — bypass state machine
await this.prisma.sellerApplication.update({
  where: { id },
  data: { status: 'APPROVED' }, // Không check transition hợp lệ!
});

// Tại sao sai:
// Status có thể nhảy từ PENDING_REVIEW → APPROVED (bỏ qua UNDER_REVIEW)
// Guard condition không được check → không cần admin role để approve

// ✅ CORRECT — luôn dùng FSM
const result = this.fsm.transition(
  currentApplication.status,
  SellerApplicationEvent.APPROVE,
  { actorRole: user.role },
);
// Nếu transition invalid → throw exception trước khi chạm DB
await this.prisma.sellerApplication.update({
  where: { id },
  data: { status: result.newStatus },
});
```

**PITFALL 2: Race condition khi 2 admin review cùng lúc**

```typescript
// ❌ WRONG — read-modify-write không atomic
const app = await this.prisma.sellerApplication.findUnique({ where: { id } });
// Admin A đọc: UNDER_REVIEW
// Admin B đọc: UNDER_REVIEW
const result = this.fsm.transition(app.status, APPROVE, context);
// Admin A update → APPROVED, emit seller.approved
// Admin B update → APPROVED lại, emit seller.approved LẦN 2 → double email!

// ✅ CORRECT — dùng optimistic locking hoặc DB-level check
await this.prisma.sellerApplication.updateMany({
  where: {
    id,
    status: SellerApplicationStatus.UNDER_REVIEW, // Chỉ update nếu vẫn UNDER_REVIEW
  },
  data: { status: SellerApplicationStatus.APPROVED },
});
// Nếu affected rows = 0 → đã bị update bởi admin khác → throw ConflictException
```

---

## 2. Prisma Schema cho Seller Onboarding

**Bước 1: Schema Definition**

```prisma
// prisma/models/seller.prisma

model SellerApplication {
  id          String   @id @default(uuid())
  userId      String   @unique // 1 user chỉ có 1 application (unique constraint)
  status      String   @default("PENDING_REVIEW")

  // Business info
  businessName    String
  businessType    String   // INDIVIDUAL | COMPANY | ENTERPRISE
  taxId           String?  // Mã số thuế (nullable cho INDIVIDUAL)
  businessAddress String

  // Contact
  contactPhone    String
  contactEmail    String

  // Documents (MinIO object keys — Phase 5)
  identityDocUrl  String?  // CCCD/CMND
  businessDocUrl  String?  // Giấy phép kinh doanh

  // Review info
  reviewerId      String?  // Admin đang review
  reviewNote      String?  // Lý do reject/approve
  reviewedAt      DateTime?

  // Resubmission tracking
  submissionCount Int      @default(1)
  lastResubmitAt  DateTime?

  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  // Relations
  user              User              @relation(fields: [userId], references: [id])
  reviewer          User?             @relation("ReviewerApplications", fields: [reviewerId], references: [id])
  statusHistories   ApplicationStatusHistory[]

  @@index([status])        // Admin query by status
  @@index([reviewerId])    // Reviewer query own applications
  @@index([createdAt])     // Sort by date
}

/**
 * Audit trail cho mọi status change
 * Immutable — không update, chỉ insert
 */
model ApplicationStatusHistory {
  id            String   @id @default(uuid())
  applicationId String
  fromStatus    String
  toStatus      String
  event         String   // SellerApplicationEvent
  actorId       String   // Ai trigger transition
  actorRole     String
  reason        String?  // Lý do reject/suspend
  metadata      Json?    // Extra context

  createdAt     DateTime @default(now())

  application   SellerApplication @relation(fields: [applicationId], references: [id])

  @@index([applicationId])
  @@index([actorId])
}

model SellerProfile {
  id          String   @id @default(uuid())
  userId      String   @unique
  shopName    String   @unique
  shopSlug    String   @unique  // URL-friendly: "my-shop-123"
  description String?
  logoUrl     String?
  bannerUrl   String?

  // Rating (denormalized từ reviews, update qua background job)
  ratingAvg   Decimal  @default(0) @db.Decimal(3, 2)
  ratingCount Int      @default(0)
  totalSales  Int      @default(0)

  // Financial (integer cents/đồng — Phase 0)
  totalRevenue      BigInt @default(0)
  pendingPayout     BigInt @default(0)

  isActive    Boolean  @default(true)
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  user        User     @relation(fields: [userId], references: [id])
  products    Product[]

  @@index([shopSlug])
  @@index([isActive, ratingAvg]) // Browse sellers by rating
}
```

---

## 3. Atomic Profile Creation

### WHY — Tại sao cần Atomic Transaction?

**Scenario không có transaction:**

```
Step 1: Create SellerProfile ✅
Step 2: Update User.role = 'SELLER' ❌ (DB crash, timeout)

Result:
- SellerProfile tồn tại
- User vẫn là BUYER
- Seller không login được với role SELLER
- Inconsistent state → manual fix cần thiết
- Support ticket: "Tôi đã đăng ký seller nhưng không đăng nhập được"
```

**Với Prisma Transaction:**
```
prisma.$transaction([
  prisma.sellerProfile.create(...),
  prisma.user.update({ role: 'SELLER' }),
  prisma.applicationStatusHistory.create(...),
])

→ Tất cả succeed hoặc tất cả rollback
→ Không có partial state
```

**Hai loại Prisma Transaction:**

| Type | Dùng khi | Timeout |
|---|---|---|
| Sequential (array) | Các operations độc lập, không cần kết quả của nhau | 5s default |
| Interactive ($transaction callback) | Operation sau cần data từ operation trước | Custom |

### HOW — Implement Seller Onboarding Flow

**Bước 1: DTOs**

```typescript
// src/modules/seller/dto/submit-application.dto.ts
import {
  IsString,
  IsEnum,
  IsOptional,
  IsEmail,
  IsPhoneNumber,
  Length,
  Matches,
} from 'class-validator';

export enum BusinessType {
  INDIVIDUAL = 'INDIVIDUAL',
  COMPANY = 'COMPANY',
  ENTERPRISE = 'ENTERPRISE',
}

export class SubmitApplicationDto {
  @IsString()
  @Length(2, 100)
  businessName: string;

  @IsEnum(BusinessType)
  businessType: BusinessType;

  @IsOptional()
  @IsString()
  @Matches(/^\d{10,14}$/, { message: 'Tax ID phải là 10-14 chữ số' })
  taxId?: string;

  @IsString()
  @Length(10, 500)
  businessAddress: string;

  @IsPhoneNumber('VN')
  contactPhone: string;

  @IsEmail()
  contactEmail: string;
}

// src/modules/seller/dto/review-application.dto.ts
import { IsEnum, IsOptional, IsString, Length } from 'class-validator';
import { SellerApplicationEvent } from '../seller-application.states';

export class ReviewApplicationDto {
  @IsEnum([
    SellerApplicationEvent.START_REVIEW,
    SellerApplicationEvent.APPROVE,
    SellerApplicationEvent.REJECT,
  ])
  event: SellerApplicationEvent;

  @IsOptional()
  @IsString()
  @Length(10, 1000)
  reason?: string; // Required khi REJECT
}
```

**Bước 2: Seller Service — Core Logic**

```typescript
// src/modules/seller/seller.service.ts
import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PrismaService } from '@common/prisma/prisma.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SellerApplicationFSM, InvalidTransitionException } from './seller-application.fsm';
import {
  SellerApplicationStatus,
  SellerApplicationEvent,
} from './seller-application.states';
import { SubmitApplicationDto } from './dto/submit-application.dto';
import { ReviewApplicationDto } from './dto/review-application.dto';
import { AuthenticatedUser } from '@modules/auth/interfaces/token-payload.interface';
import { AuditService } from '@modules/audit/audit.service';
import { generateSlug } from '@common/utils/slug.util';

@Injectable()
export class SellerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fsm: SellerApplicationFSM,
    private readonly eventEmitter: EventEmitter2,
    private readonly auditService: AuditService,
  ) {}

  /**
   * User submit seller application
   *
   * Business rules:
   * - 1 user chỉ có 1 application (unique constraint ở DB)
   * - User đã là SELLER không cần apply lại
   * - Application REJECTED có thể resubmit (khác operation)
   */
  async submitApplication(
    userId: string,
    dto: SubmitApplicationDto,
  ) {
    // Check user đã là SELLER chưa
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });

    if (user?.role === 'SELLER') {
      throw new ConflictException('You are already a seller');
    }

    // Check đã có application đang pending chưa
    const existingApplication = await this.prisma.sellerApplication.findUnique({
      where: { userId },
      select: { id: true, status: true },
    });

    if (existingApplication) {
      const blockingStatuses = [
        SellerApplicationStatus.PENDING_REVIEW,
        SellerApplicationStatus.UNDER_REVIEW,
        SellerApplicationStatus.APPROVED,
      ];

      if (blockingStatuses.includes(existingApplication.status as SellerApplicationStatus)) {
        throw new ConflictException(
          `You already have an application with status: ${existingApplication.status}`,
        );
      }

      // REJECTED → user cần resubmit (khác endpoint)
      if (existingApplication.status === SellerApplicationStatus.REJECTED) {
        throw new BadRequestException(
          'Your previous application was rejected. Please use the resubmit endpoint.',
        );
      }
    }

    // Tạo application
    const application = await this.prisma.sellerApplication.create({
      data: {
        userId,
        ...dto,
        status: SellerApplicationStatus.PENDING_REVIEW,
        // Tạo history entry đầu tiên
        statusHistories: {
          create: {
            fromStatus: '',
            toStatus: SellerApplicationStatus.PENDING_REVIEW,
            event: 'SUBMIT',
            actorId: userId,
            actorRole: 'BUYER',
          },
        },
      },
      include: { statusHistories: true },
    });

    this.auditService.log({
      action: 'SELLER_APPLICATION_SUBMITTED',
      userId,
      resource: 'SellerApplication',
      resourceId: application.id,
    });

    return application;
  }

  /**
   * Seller resubmit sau khi bị REJECTED
   * Dùng FSM để validate transition
   */
  async resubmitApplication(
    userId: string,
    dto: SubmitApplicationDto,
  ) {
    const application = await this.prisma.sellerApplication.findUnique({
      where: { userId },
    });

    if (!application) {
      throw new NotFoundException('No application found');
    }

    // FSM validate: chỉ REJECTED mới resubmit được
    let transitionResult;
    try {
      transitionResult = this.fsm.transition(
        application.status as SellerApplicationStatus,
        SellerApplicationEvent.RESUBMIT,
        { actorRole: 'BUYER' },
      );
    } catch (error) {
      if (error instanceof InvalidTransitionException) {
        throw new UnprocessableEntityException(error.message);
      }
      throw error;
    }

    // Atomic: update application + add history
    const updated = await this.prisma.$transaction(async (tx) => {
      const updatedApp = await tx.sellerApplication.update({
        where: {
          id: application.id,
          status: SellerApplicationStatus.REJECTED, // Optimistic lock
        },
        data: {
          ...dto,
          status: transitionResult.newStatus,
          reviewerId: null,    // Reset reviewer
          reviewNote: null,    // Reset note
          reviewedAt: null,
          submissionCount: { increment: 1 },
          lastResubmitAt: new Date(),
        },
      });

      if (!updatedApp) {
        throw new ConflictException('Application status changed concurrently');
      }

      await tx.applicationStatusHistory.create({
        data: {
          applicationId: application.id,
          fromStatus: transitionResult.previousStatus,
          toStatus: transitionResult.newStatus,
          event: SellerApplicationEvent.RESUBMIT,
          actorId: userId,
          actorRole: 'BUYER',
        },
      });

      return updatedApp;
    });

    // Emit events (sau khi transaction commit)
    for (const event of transitionResult.eventsToEmit) {
      this.eventEmitter.emit(event, { applicationId: application.id, userId });
    }

    return updated;
  }

  /**
   * Admin review application — START_REVIEW, APPROVE, hoặc REJECT
   * Nếu APPROVE → atomic: tạo SellerProfile + upgrade User role
   */
  async reviewApplication(
    applicationId: string,
    reviewer: AuthenticatedUser,
    dto: ReviewApplicationDto,
  ) {
    // Validate: REJECT cần reason
    if (
      dto.event === SellerApplicationEvent.REJECT &&
      !dto.reason
    ) {
      throw new BadRequestException('Reason is required when rejecting an application');
    }

    const application = await this.prisma.sellerApplication.findUnique({
      where: { id: applicationId },
      include: { user: { select: { id: true, displayName: true, email: true } } },
    });

    if (!application) {
      throw new NotFoundException('Application not found');
    }

    // FSM validate transition
    let transitionResult;
    try {
      transitionResult = this.fsm.transition(
        application.status as SellerApplicationStatus,
        dto.event,
        { actorRole: reviewer.role, reason: dto.reason },
      );
    } catch (error) {
      if (error instanceof InvalidTransitionException) {
        throw new UnprocessableEntityException(error.message);
      }
      throw error;
    }

    // Nếu APPROVE → cần atomic transaction phức tạp hơn
    if (dto.event === SellerApplicationEvent.APPROVE) {
      return this.approveApplicationAtomic(application, reviewer, transitionResult);
    }

    // START_REVIEW hoặc REJECT — đơn giản hơn
    return this.simpleStatusUpdate(application, reviewer, dto, transitionResult);
  }

  /**
   * ATOMIC approval:
   * 1. Update application status → APPROVED
   * 2. Create SellerProfile
   * 3. Upgrade User role → SELLER
   * 4. Add status history
   *
   * TẤT CẢ trong 1 transaction → không có partial state
   */
  private async approveApplicationAtomic(
    application: any,
    reviewer: AuthenticatedUser,
    transitionResult: any,
  ) {
    const shopSlug = await this.generateUniqueSlug(application.businessName);

    // Interactive transaction — có thể dùng kết quả của step trước
    const result = await this.prisma.$transaction(async (tx) => {
      // Step 1: Update application status với optimistic lock
      const updatedApp = await tx.sellerApplication.updateMany({
        where: {
          id: application.id,
          status: SellerApplicationStatus.UNDER_REVIEW, // Phải đang UNDER_REVIEW
        },
        data: {
          status: transitionResult.newStatus,
          reviewerId: reviewer.userId,
          reviewNote: null, // Approved không cần note
          reviewedAt: new Date(),
        },
      });

      // Optimistic lock failed — ai đó đã update trước
      if (updatedApp.count === 0) {
        throw new ConflictException(
          'Application was already processed by another reviewer',
        );
      }

      // Step 2: Tạo SellerProfile
      const sellerProfile = await tx.sellerProfile.create({
        data: {
          userId: application.userId,
          shopName: application.businessName,
          shopSlug,
          isActive: true,
        },
      });

      // Step 3: Upgrade User role BUYER → SELLER
      await tx.user.update({
        where: { id: application.userId },
        data: { role: 'SELLER' },
      });

      // Step 4: Add status history
      await tx.applicationStatusHistory.create({
        data: {
          applicationId: application.id,
          fromStatus: transitionResult.previousStatus,
          toStatus: transitionResult.newStatus,
          event: SellerApplicationEvent.APPROVE,
          actorId: reviewer.userId,
          actorRole: reviewer.role,
          metadata: { shopSlug, sellerProfileId: sellerProfile.id },
        },
      });

      return { application: updatedApp, sellerProfile };
    });

    // Emit events NGOÀI transaction (sau khi commit thành công)
    // Nếu event emission fail, data đã được lưu → retry event bằng Outbox (Phase 8)
    for (const eventName of transitionResult.eventsToEmit) {
      this.eventEmitter.emit(eventName, {
        applicationId: application.id,
        userId: application.userId,
        sellerProfileId: result.sellerProfile.id,
        email: application.user.email,
        displayName: application.user.displayName,
        shopName: application.businessName,
      });
    }

    // Audit log
    this.auditService.log({
      action: 'SELLER_APPLICATION_APPROVED',
      userId: reviewer.userId,
      resource: 'SellerApplication',
      resourceId: application.id,
      metadata: { applicantId: application.userId },
    });

    return result;
  }

  /**
   * Simple status update cho START_REVIEW và REJECT
   */
  private async simpleStatusUpdate(
    application: any,
    reviewer: AuthenticatedUser,
    dto: ReviewApplicationDto,
    transitionResult: any,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const updateData: Record<string, any> = {
        status: transitionResult.newStatus,
        reviewerId: reviewer.userId,
        reviewedAt: new Date(),
      };

      if (dto.event === SellerApplicationEvent.REJECT) {
        updateData.reviewNote = dto.reason;
      }

      // Optimistic lock — check status vẫn là expected
      const updated = await tx.sellerApplication.updateMany({
        where: {
          id: application.id,
          status: transitionResult.previousStatus,
        },
        data: updateData,
      });

      if (updated.count === 0) {
        throw new ConflictException('Application status changed concurrently');
      }

      await tx.applicationStatusHistory.create({
        data: {
          applicationId: application.id,
          fromStatus: transitionResult.previousStatus,
          toStatus: transitionResult.newStatus,
          event: dto.event,
          actorId: reviewer.userId,
          actorRole: reviewer.role,
          reason: dto.reason,
        },
      });

      return tx.sellerApplication.findUnique({ where: { id: application.id } });
    });

    // Emit events
    for (const eventName of transitionResult.eventsToEmit) {
      this.eventEmitter.emit(eventName, {
        applicationId: application.id,
        userId: application.userId,
        reason: dto.reason,
      });
    }

    this.auditService.log({
      action: `SELLER_APPLICATION_${dto.event}`,
      userId: reviewer.userId,
      resource: 'SellerApplication',
      resourceId: application.id,
      metadata: { reason: dto.reason },
    });

    return result;
  }

  /**
   * Admin suspend seller (vi phạm policy)
   * Atomic: Update profile isActive + Application status
   */
  async suspendSeller(
    applicationId: string,
    admin: AuthenticatedUser,
    reason: string,
  ) {
    const application = await this.prisma.sellerApplication.findUnique({
      where: { id: applicationId },
      select: { id: true, status: true, userId: true },
    });

    if (!application) throw new NotFoundException('Application not found');

    let transitionResult;
    try {
      transitionResult = this.fsm.transition(
        application.status as SellerApplicationStatus,
        SellerApplicationEvent.SUSPEND,
        { actorRole: admin.role, reason },
      );
    } catch (error) {
      if (error instanceof InvalidTransitionException) {
        throw new UnprocessableEntityException(error.message);
      }
      throw error;
    }

    await this.prisma.$transaction([
      // Update application status
      this.prisma.sellerApplication.update({
        where: { id: applicationId },
        data: {
          status: transitionResult.newStatus,
          reviewNote: reason,
          reviewedAt: new Date(),
        },
      }),
      // Deactivate seller profile (products không hiển thị)
      this.prisma.sellerProfile.update({
        where: { userId: application.userId },
        data: { isActive: false },
      }),
      // Downgrade user role (seller không thể list product mới)
      this.prisma.user.update({
        where: { id: application.userId },
        data: { role: 'BUYER' },
      }),
      // History
      this.prisma.applicationStatusHistory.create({
        data: {
          applicationId,
          fromStatus: transitionResult.previousStatus,
          toStatus: transitionResult.newStatus,
          event: SellerApplicationEvent.SUSPEND,
          actorId: admin.userId,
          actorRole: admin.role,
          reason,
        },
      }),
    ]);

    for (const eventName of transitionResult.eventsToEmit) {
      this.eventEmitter.emit(eventName, {
        applicationId,
        userId: application.userId,
        reason,
      });
    }

    this.auditService.log({
      action: 'SELLER_SUSPENDED',
      userId: admin.userId,
      resource: 'SellerApplication',
      resourceId: applicationId,
      metadata: { reason, suspendedUserId: application.userId },
    });
  }

  // ─── Query methods ──────────────────────────────────────────────────────────

  async getApplicationStatus(userId: string) {
    const application = await this.prisma.sellerApplication.findUnique({
      where: { userId },
      include: {
        statusHistories: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });

    if (!application) throw new NotFoundException('No application found');
    return application;
  }

  async listApplicationsForAdmin(
    status?: SellerApplicationStatus,
    page = 1,
    limit = 20,
  ) {
    const where = status ? { status } : {};

    const [applications, total] = await this.prisma.$transaction([
      this.prisma.sellerApplication.findMany({
        where,
        orderBy: { createdAt: 'asc' }, // FIFO — review theo thứ tự submit
        skip: (page - 1) * limit,
        take: limit,
        include: {
          user: { select: { email: true, displayName: true } },
        },
      }),
      this.prisma.sellerApplication.count({ where }),
    ]);

    return {
      applications,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    };
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  /**
   * Generate unique shop slug từ business name
   * "Cửa Hàng Áo Đẹp" → "cua-hang-ao-dep-abc123"
   */
  private async generateUniqueSlug(businessName: string): Promise<string> {
    const base = generateSlug(businessName); // Normalize + slugify
    let slug = base;
    let attempt = 0;

    while (attempt < 5) {
      const existing = await this.prisma.sellerProfile.findUnique({
        where: { shopSlug: slug },
        select: { id: true },
      });

      if (!existing) return slug;

      // Thêm random suffix để tránh conflict
      slug = `${base}-${Math.random().toString(36).slice(2, 8)}`;
      attempt++;
    }

    throw new Error('Unable to generate unique slug after 5 attempts');
  }
}
```

**Bước 3: Slug utility**

```typescript
// src/common/utils/slug.util.ts

/**
 * Convert string sang URL-friendly slug
 * Hỗ trợ tiếng Việt → Latin
 */
export function generateSlug(text: string): string {
  return text
    .toLowerCase()
    // Normalize tiếng Việt (NFC → NFD để tách diacritics)
    .normalize('NFD')
    // Xóa diacritics
    .replace(/[\u0300-\u036f]/g, '')
    // Xóa ký tự đặc biệt, giữ chữ/số/dấu cách
    .replace(/[^a-z0-9\s-]/g, '')
    // Trim và replace spaces với dash
    .trim()
    .replace(/\s+/g, '-')
    // Xóa nhiều dash liên tiếp
    .replace(/-+/g, '-')
    .slice(0, 50); // Max length
}
```

### ⚠️ PITFALLS — Atomic Transaction

**PITFALL 1: Emit events TRONG transaction**

```typescript
// ❌ WRONG — emit event trước khi transaction commit
await this.prisma.$transaction(async (tx) => {
  await tx.sellerApplication.update({ ... });
  await tx.sellerProfile.create({ ... });
  await tx.user.update({ ... });

  // Event được emit trước khi commit!
  this.eventEmitter.emit('seller.approved', { ... }); // ❌
});

// Tại sao sai:
// Transaction chưa commit → event listener chạy → đọc DB → data chưa có
// Transaction rollback → event đã emit → listener đã gửi email → cannot undo

// ✅ CORRECT — emit SAU khi transaction thành công
const result = await this.prisma.$transaction(async (tx) => { ... });
// Transaction đã commit
this.eventEmitter.emit('seller.approved', { ... }); // ✅
```

**PITFALL 2: Không handle PrismaClientKnownRequestError trong transaction**

```typescript
// ❌ WRONG — không handle unique constraint violation
await this.prisma.$transaction(async (tx) => {
  await tx.sellerProfile.create({
    data: { userId, shopSlug }, // shopSlug trùng → P2002 unique constraint
  });
  // Exception uncaught → transaction rollback nhưng error message không friendly
});

// ✅ CORRECT — wrap và map Prisma errors
try {
  await this.prisma.$transaction(async (tx) => {
    await tx.sellerProfile.create({ data: { userId, shopSlug } });
  });
} catch (error) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      throw new ConflictException('Shop name already taken. Please choose another.');
    }
  }
  throw error;
}
```

**PITFALL 3: Long-running transaction giữ DB lock**

```typescript
// ❌ WRONG — HTTP call hoặc heavy computation trong transaction
await this.prisma.$transaction(async (tx) => {
  await tx.sellerApplication.update({ ... });

  // HTTP call trong transaction → giữ DB lock trong suốt thời gian HTTP call
  await this.emailService.sendWelcomeEmail(email); // Có thể 2-5 giây!

  await tx.sellerProfile.create({ ... });
});

// Tại sao sai:
// DB lock bị giữ → concurrent requests bị block → throughput giảm mạnh
// PgBouncer transaction mode: connection không trả pool khi đang giữ lock

// ✅ CORRECT — chỉ để DB operations trong transaction
const result = await this.prisma.$transaction(async (tx) => {
  await tx.sellerApplication.update({ ... });
  await tx.sellerProfile.create({ ... });
  return result;
});

// Side effects NGOÀI transaction
await this.emailService.sendWelcomeEmail(email);
```

---

## 4. Post-approval Side Effects (Event-driven)

### WHY — Tại sao dùng Event Emitter thay vì gọi trực tiếp?

```typescript
// ❌ Tight coupling — ApprovalService phải biết về EmailService, NotificationService, etc.
async approveApplication(id: string) {
  await this.updateStatus(id, 'APPROVED');
  await this.emailService.sendWelcomeEmail(...);         // Coupling 1
  await this.notificationService.notify(...);            // Coupling 2
  await this.analyticsService.trackApproval(...);        // Coupling 3
  await this.searchIndexService.indexSeller(...);        // Coupling 4
  // Thêm feature mới → phải sửa approveApplication
}

// ✅ Loose coupling — SellerService không biết ai lắng nghe
this.eventEmitter.emit('seller.approved', payload);
// EmailService, NotificationService, etc. tự subscribe
// Thêm feature mới → chỉ cần thêm listener mới
```

### HOW — Implement Event Listeners

**Bước 1: Event Payload Interfaces**

```typescript
// src/modules/seller/events/seller.events.ts

export interface SellerApprovedEvent {
  applicationId: string;
  userId: string;
  sellerProfileId: string;
  email: string;
  displayName: string;
  shopName: string;
}

export interface SellerRejectedEvent {
  applicationId: string;
  userId: string;
  reason: string;
  email: string;
}

export interface SellerSuspendedEvent {
  applicationId: string;
  userId: string;
  reason: string;
  email: string;
}

export interface SellerResubmittedEvent {
  applicationId: string;
  userId: string;
}

// Event name constants để tránh typo
export const SELLER_EVENTS = {
  APPROVED:     'seller.approved',
  REJECTED:     'seller.rejected',
  SUSPENDED:    'seller.suspended',
  RESUBMITTED:  'seller.resubmitted',
  REVIEW_STARTED: 'seller.review.started',
} as const;
```

**Bước 2: Seller Event Listener**

```typescript
// src/modules/seller/listeners/seller-notification.listener.ts
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { SELLER_EVENTS, SellerApprovedEvent, SellerRejectedEvent, SellerSuspendedEvent } from '../events/seller.events';
// import { EmailService } from '@modules/email/email.service';
// import { NotificationService } from '@modules/notification/notification.service';

@Injectable()
export class SellerNotificationListener {
  private readonly logger = new Logger(SellerNotificationListener.name);

  // constructor(
  //   private readonly emailService: EmailService,
  //   private readonly notificationService: NotificationService,
  // ) {}

  @OnEvent(SELLER_EVENTS.APPROVED)
  async handleSellerApproved(payload: SellerApprovedEvent): Promise<void> {
    this.logger.log(`Seller approved: ${payload.userId}, shop: ${payload.shopName}`);

    try {
      // Send welcome email
      // await this.emailService.send({
      //   to: payload.email,
      //   template: 'seller-welcome',
      //   data: { displayName: payload.displayName, shopName: payload.shopName },
      // });

      // In-app notification
      // await this.notificationService.push({
      //   userId: payload.userId,
      //   title: 'Chúc mừng! Bạn đã trở thành Seller',
      //   body: `Shop "${payload.shopName}" của bạn đã được kích hoạt.`,
      //   type: 'SELLER_APPROVED',
      // });

      this.logger.log(`Notifications sent for approved seller: ${payload.userId}`);
    } catch (error) {
      // Listener fail KHÔNG rollback transaction (đã commit rồi)
      // Log để retry thủ công hoặc Outbox Pattern (Phase 8)
      this.logger.error('Failed to send seller approved notifications', {
        error,
        payload,
      });
    }
  }

  @OnEvent(SELLER_EVENTS.REJECTED)
  async handleSellerRejected(payload: SellerRejectedEvent): Promise<void> {
    this.logger.log(`Seller rejected: ${payload.userId}, reason: ${payload.reason}`);

    try {
      // await this.emailService.send({
      //   to: payload.email,
      //   template: 'seller-rejected',
      //   data: { reason: payload.reason },
      // });
    } catch (error) {
      this.logger.error('Failed to send seller rejected notification', { error, payload });
    }
  }

  @OnEvent(SELLER_EVENTS.SUSPENDED)
  async handleSellerSuspended(payload: SellerSuspendedEvent): Promise<void> {
    this.logger.warn(`Seller suspended: ${payload.userId}, reason: ${payload.reason}`);

    try {
      // Send suspension notice
      // Deindex seller products từ Elasticsearch (Phase 6)
      // Cancel pending flash sales (Phase 7)
    } catch (error) {
      this.logger.error('Failed to handle seller suspension side effects', { error, payload });
    }
  }
}
```

**Bước 3: Search Index Listener (Preview Phase 6)**

```typescript
// src/modules/seller/listeners/seller-search.listener.ts
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { SELLER_EVENTS, SellerApprovedEvent, SellerSuspendedEvent } from '../events/seller.events';

@Injectable()
export class SellerSearchListener {
  private readonly logger = new Logger(SellerSearchListener.name);

  @OnEvent(SELLER_EVENTS.APPROVED)
  async indexSeller(payload: SellerApprovedEvent): Promise<void> {
    // Phase 6: Index seller profile vào Elasticsearch
    // await this.elasticsearchService.index({
    //   index: 'sellers',
    //   id: payload.sellerProfileId,
    //   document: { shopName: payload.shopName, ... },
    // });
    this.logger.log(`TODO Phase 6: Index seller ${payload.sellerProfileId} to Elasticsearch`);
  }

  @OnEvent(SELLER_EVENTS.SUSPENDED)
  async deindexSeller(payload: SellerSuspendedEvent): Promise<void> {
    // Phase 6: Remove seller khỏi search index
    this.logger.log(`TODO Phase 6: Deindex seller for userId ${payload.userId}`);
  }
}
```

---

## 5. Seller Controller

```typescript
// src/modules/seller/seller.controller.ts
import {
  Controller,
  Post,
  Get,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
  DefaultValuePipe,
  ParseIntPipe,
} from '@nestjs/common';
import { JwtAuthGuard } from '@common/guards/jwt-auth.guard';
import { PermissionsGuard } from '@common/guards/permissions.guard';
import { RequirePermissions } from '@common/decorators/permissions.decorator';
import { AdminAction } from '@common/decorators/admin-action.decorator';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { Idempotent } from '@common/idempotency/idempotency.decorator';
import { AuthenticatedUser } from '@modules/auth/interfaces/token-payload.interface';
import { PERMISSIONS } from '@modules/authz/permissions';
import { SellerService } from './seller.service';
import { SubmitApplicationDto } from './dto/submit-application.dto';
import { ReviewApplicationDto } from './dto/review-application.dto';
import { SellerApplicationStatus } from './seller-application.states';

@Controller('sellers')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SellerController {
  constructor(private readonly sellerService: SellerService) {}

  /**
   * User submit seller application
   * Idempotent: submit nhiều lần với cùng key → chỉ tạo 1 application
   */
  @Post('apply')
  @Idempotent()
  @RequirePermissions(PERMISSIONS.SELLER_ONBOARD)
  @HttpCode(HttpStatus.CREATED)
  async submitApplication(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SubmitApplicationDto,
  ) {
    return this.sellerService.submitApplication(user.userId, dto);
  }

  /**
   * Resubmit sau khi bị REJECTED
   */
  @Post('apply/resubmit')
  @Idempotent()
  @RequirePermissions(PERMISSIONS.SELLER_ONBOARD)
  @HttpCode(HttpStatus.OK)
  async resubmitApplication(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SubmitApplicationDto,
  ) {
    return this.sellerService.resubmitApplication(user.userId, dto);
  }

  /**
   * User check application status của mình
   */
  @Get('apply/status')
  @RequirePermissions(PERMISSIONS.USER_READ_OWN)
  async getApplicationStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.sellerService.getApplicationStatus(user.userId);
  }

  /**
   * Admin list applications với filter theo status
   */
  @Get('applications')
  @RequirePermissions(PERMISSIONS.SELLER_APPROVE)
  async listApplications(
    @Query('status') status?: SellerApplicationStatus,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page = 1,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit = 20,
  ) {
    return this.sellerService.listApplicationsForAdmin(status, page, limit);
  }

  /**
   * Admin review application (START_REVIEW, APPROVE, REJECT)
   */
  @Patch('applications/:id/review')
  @RequirePermissions(PERMISSIONS.SELLER_APPROVE)
  @AdminAction({
    description: 'Review seller application',
    risk: 'HIGH',
  })
  @HttpCode(HttpStatus.OK)
  async reviewApplication(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() reviewer: AuthenticatedUser,
    @Body() dto: ReviewApplicationDto,
  ) {
    return this.sellerService.reviewApplication(id, reviewer, dto);
  }

  /**
   * Admin suspend seller
   */
  @Post('applications/:id/suspend')
  @RequirePermissions(PERMISSIONS.SELLER_APPROVE)
  @AdminAction({
    description: 'Suspend seller account',
    risk: 'HIGH',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  async suspendSeller(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() admin: AuthenticatedUser,
    @Body('reason') reason: string,
  ) {
    await this.sellerService.suspendSeller(id, admin, reason);
  }
}
```

---

## 6. Seller Module Assembly

```typescript
// src/modules/seller/seller.module.ts
import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { SellerController } from './seller.controller';
import { SellerService } from './seller.service';
import { SellerApplicationFSM } from './seller-application.fsm';
import { SellerNotificationListener } from './listeners/seller-notification.listener';
import { SellerSearchListener } from './listeners/seller-search.listener';

@Module({
  imports: [
    EventEmitterModule.forRoot({
      // Wildcard listeners: on('seller.*')
      wildcard: true,
      // Không crash app khi listener throw (log instead)
      ignoreErrors: false,
      // Max listeners per event (tránh memory leak warning)
      maxListeners: 10,
    }),
  ],
  controllers: [SellerController],
  providers: [
    SellerService,
    SellerApplicationFSM,
    SellerNotificationListener,
    SellerSearchListener,
  ],
  exports: [SellerService],
})
export class SellerModule {}
```

---

## 7. Testing

**Unit Test FSM:**

```typescript
// src/modules/seller/seller-application.fsm.spec.ts
import { SellerApplicationFSM, InvalidTransitionException } from './seller-application.fsm';
import { SellerApplicationStatus, SellerApplicationEvent } from './seller-application.states';

describe('SellerApplicationFSM', () => {
  let fsm: SellerApplicationFSM;

  beforeEach(() => {
    fsm = new SellerApplicationFSM();
  });

  describe('Valid transitions', () => {
    it('PENDING_REVIEW → UNDER_REVIEW (admin)', () => {
      const result = fsm.transition(
        SellerApplicationStatus.PENDING_REVIEW,
        SellerApplicationEvent.START_REVIEW,
        { actorRole: 'ADMIN' },
      );
      expect(result.newStatus).toBe(SellerApplicationStatus.UNDER_REVIEW);
      expect(result.eventsToEmit).toContain('seller.review.started');
    });

    it('UNDER_REVIEW → APPROVED (admin)', () => {
      const result = fsm.transition(
        SellerApplicationStatus.UNDER_REVIEW,
        SellerApplicationEvent.APPROVE,
        { actorRole: 'ADMIN' },
      );
      expect(result.newStatus).toBe(SellerApplicationStatus.APPROVED);
      expect(result.eventsToEmit).toContain('seller.approved');
    });

    it('UNDER_REVIEW → REJECTED with reason', () => {
      const result = fsm.transition(
        SellerApplicationStatus.UNDER_REVIEW,
        SellerApplicationEvent.REJECT,
        { actorRole: 'ADMIN', reason: 'Insufficient documents' },
      );
      expect(result.newStatus).toBe(SellerApplicationStatus.REJECTED);
    });

    it('REJECTED → PENDING_REVIEW (resubmit)', () => {
      const result = fsm.transition(
        SellerApplicationStatus.REJECTED,
        SellerApplicationEvent.RESUBMIT,
        { actorRole: 'BUYER' },
      );
      expect(result.newStatus).toBe(SellerApplicationStatus.PENDING_REVIEW);
    });
  });

  describe('Invalid transitions', () => {
    it('should throw when BUYER tries to approve', () => {
      expect(() =>
        fsm.transition(
          SellerApplicationStatus.UNDER_REVIEW,
          SellerApplicationEvent.APPROVE,
          { actorRole: 'BUYER' }, // Guard fail
        ),
      ).toThrow(InvalidTransitionException);
    });

    it('should throw PENDING_REVIEW → APPROVED (skip UNDER_REVIEW)', () => {
      expect(() =>
        fsm.transition(
          SellerApplicationStatus.PENDING_REVIEW,
          SellerApplicationEvent.APPROVE,
          { actorRole: 'ADMIN' },
        ),
      ).toThrow(InvalidTransitionException);
    });

    it('should throw REJECT without reason', () => {
      expect(() =>
        fsm.transition(
          SellerApplicationStatus.UNDER_REVIEW,
          SellerApplicationEvent.REJECT,
          { actorRole: 'ADMIN' }, // No reason → guard fail
        ),
      ).toThrow(InvalidTransitionException);
    });

    it('should throw APPROVED → PENDING_REVIEW (no such transition)', () => {
      expect(() =>
        fsm.transition(
          SellerApplicationStatus.APPROVED,
          SellerApplicationEvent.RESUBMIT,
          { actorRole: 'SELLER' },
        ),
      ).toThrow(InvalidTransitionException);
    });
  });

  describe('canTransition', () => {
    it('should return false without throwing', () => {
      const result = fsm.canTransition(
        SellerApplicationStatus.APPROVED,
        SellerApplicationEvent.RESUBMIT,
        { actorRole: 'SELLER' },
      );
      expect(result).toBe(false);
    });
  });
});
```

**Integration Test (Approval Flow):**

```typescript
// src/modules/seller/seller.service.spec.ts
describe('SellerService.reviewApplication', () => {
  it('should atomically approve: profile created + role upgraded', async () => {
    // Arrange: existing UNDER_REVIEW application
    const application = await prisma.sellerApplication.create({
      data: { userId: buyerUser.id, status: 'UNDER_REVIEW', /* ... */ },
    });

    // Act
    await sellerService.reviewApplication(
      application.id,
      adminUser,
      { event: SellerApplicationEvent.APPROVE },
    );

    // Assert: all 3 entities updated
    const updatedApp = await prisma.sellerApplication.findUnique({ where: { id: application.id } });
    expect(updatedApp.status).toBe('APPROVED');

    const sellerProfile = await prisma.sellerProfile.findUnique({ where: { userId: buyerUser.id } });
    expect(sellerProfile).not.toBeNull();
    expect(sellerProfile.isActive).toBe(true);

    const updatedUser = await prisma.user.findUnique({ where: { id: buyerUser.id } });
    expect(updatedUser.role).toBe('SELLER');

    const history = await prisma.applicationStatusHistory.findFirst({
      where: { applicationId: application.id, toStatus: 'APPROVED' },
    });
    expect(history).not.toBeNull();
    expect(history.actorId).toBe(adminUser.userId);
  });

  it('should rollback all changes if profile creation fails', async () => {
    // Mock: force sellerProfile.create to fail (unique constraint)
    jest.spyOn(prisma.sellerProfile, 'create').mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint', { code: 'P2002', clientVersion: '' }),
    );

    await expect(
      sellerService.reviewApplication(application.id, adminUser, { event: SellerApplicationEvent.APPROVE }),
    ).rejects.toThrow();

    // Application status should NOT have changed (rollback)
    const app = await prisma.sellerApplication.findUnique({ where: { id: application.id } });
    expect(app.status).toBe('UNDER_REVIEW'); // Unchanged
  });
});
```

---

## ✅ Tiêu chí hoàn thành — Demo được

**State Machine:**
- [ ] `POST /sellers/apply` → tạo application với status `PENDING_REVIEW`
- [ ] Submit lại khi đang `PENDING_REVIEW` → 409 Conflict
- [ ] `PATCH /sellers/applications/:id/review` với `event: START_REVIEW` (admin) → status `UNDER_REVIEW`
- [ ] `START_REVIEW` từ BUYER → 422 InvalidTransition (guard fail)
- [ ] APPROVE khi status là `PENDING_REVIEW` (không qua UNDER_REVIEW) → 422

**Atomic Transaction:**
- [ ] APPROVE → SellerProfile tồn tại + User.role = `SELLER` + ApplicationStatusHistory entry
- [ ] Simulate failure trong transaction → tất cả rollback, không có partial state
- [ ] 2 admin approve cùng lúc → 1 thành công, 1 nhận 409 Conflict (optimistic lock)

**Event-driven:**
- [ ] APPROVE → log `seller.approved` event (kiểm tra console/logger)
- [ ] REJECT → log `seller.rejected` event với reason
- [ ] Listener fail không làm crash main flow (data đã commit)

**Admin:**
- [ ] `GET /sellers/applications?status=PENDING_REVIEW` → paginated list
- [ ] Mọi admin action tạo AuditLog entry

**Idempotency:**
- [ ] Submit application 2 lần với cùng `Idempotency-Key` → 1 record duy nhất trong DB

---

## ❓ Câu hỏi phỏng vấn

### 🔥 State Machine

**Q: Tại sao cần State Machine cho Seller Onboarding? If/else không đủ sao?**

> A: If/else không scale khi business logic phức tạp. Với 5 states và 6 transitions, if/else cần ~15 conditions. Khi thêm state mới (e.g., `DOCUMENT_VERIFICATION`), phải sửa rất nhiều chỗ. State Machine tách biệt "state graph" ra khỏi "business logic" — thêm state mới chỉ cần thêm vào transition table, không đụng code khác. Thêm nữa: FSM có thể visualize (draw state diagram từ transition table), test từng transition riêng lẻ, và log rõ ràng "invalid transition" thay vì logic bug âm thầm.

**Q: Race condition khi 2 admin approve cùng lúc — xử lý thế nào?**

> A: Dùng optimistic locking ở DB level: `updateMany({ where: { id, status: 'UNDER_REVIEW' } })`. Nếu `count === 0` sau update, nghĩa là status đã bị thay đổi bởi người khác — throw ConflictException. Admin thứ 2 sẽ nhận 409 và biết cần refresh. Alternative: pessimistic locking với `SELECT FOR UPDATE` — nhưng giữ DB lock lâu hơn, throughput thấp hơn. Optimistic locking tốt hơn cho low-contention scenarios như admin review (ít người review cùng lúc).

**Q: Làm sao visualize state machine để document cho team?**

> A: Generate Mermaid diagram từ `SELLER_APPLICATION_TRANSITIONS` array:
> ```
> stateDiagram-v2
>   PENDING_REVIEW --> UNDER_REVIEW : START_REVIEW [admin]
>   UNDER_REVIEW --> APPROVED : APPROVE [admin]
>   UNDER_REVIEW --> REJECTED : REJECT [admin, reason required]
>   REJECTED --> PENDING_REVIEW : RESUBMIT [user]
>   APPROVED --> SUSPENDED : SUSPEND [admin, reason required]
>   SUSPENDED --> APPROVED : UNSUSPEND [admin]
> ```
> Code có thể generate diagram này tự động từ transition table — luôn up-to-date với implementation.

### 🔥 Atomic Transaction

**Q: Tại sao dùng interactive transaction thay vì sequential transaction cho approval?**

> A: Sequential transaction (`prisma.$transaction([op1, op2, op3])`) — tốt cho các operations độc lập, không cần kết quả của nhau. Interactive transaction (`prisma.$transaction(async (tx) => { ... })`) — cần khi có conditional logic: "nếu updateMany trả về count=0 thì throw ConflictException trước khi chạy create". Với approval flow, chúng ta cần check kết quả của `updateMany` để detect concurrent modification — không thể làm với sequential transaction.

**Q: Transaction timeout mặc định của Prisma là bao lâu? Vấn đề gì?**

> A: Default 5 giây. Nếu transaction chứa slow query hoặc bị block bởi lock contention, sẽ throw `TransactionExpiredError`. Giải pháp: (1) Tăng timeout (`$transaction(..., { timeout: 10000 })`). (2) Tối ưu queries trong transaction (add index, select minimum). (3) Di chuyển heavy operations ra ngoài transaction. PgBouncer transaction mode: connection trả về pool sau mỗi transaction — nếu transaction quá lâu, connection pool cạn → other requests timeout.

**Q: Sau khi transaction commit, event emission fail → xử lý thế nào?**

> A: Data đã persist — không rollback được. Đây là "dual write problem": write to DB + emit event không atomic. Giải pháp production: **Outbox Pattern** (Phase 8) — trong transaction, ghi event vào bảng `outbox` (cùng DB). Separate process đọc `outbox` và emit event, mark as processed. Guaranteed delivery vì cùng transaction. Nếu emission fail → retry từ outbox. Trong Phase 4 hiện tại, chúng ta dùng `try/catch` trong listener để log error và alert — manual retry nếu cần.

### 🔥 Business Logic

**Q: Tại sao emit events NGOÀI transaction thay vì trong?**

> A: (1) **Consistency**: Event listener đọc DB — nếu emit trong transaction, data chưa được commit, listener đọc → không thấy → bug. (2) **Side effects irreversibility**: Email đã gửi thì không thu hồi được. Nếu emit trong transaction và transaction sau đó rollback → email đã gửi nhưng data không có → inconsistency. Emitting sau commit đảm bảo "event chỉ emit khi data đã persist". (3) **Lock duration**: Emit trong transaction giữ DB lock suốt thời gian event processing → throughput giảm.

**Q: Nếu seller bị suspend, tất cả products của họ xử lý thế nào?**

> A: Tùy business requirement. Options: (1) Soft hide — product vẫn trong DB nhưng không hiện ra search/browse (`WHERE sellerProfile.isActive = true`). (2) Mark products as SUSPENDED — cần bulk update, có thể chậm nếu seller có 10,000 products. (3) Deindex khỏi Elasticsearch — search không tìm thấy, nhưng direct link vẫn accessible. Approach tốt nhất: suspension listener trigger background job deindex Elasticsearch và update product visibility. Direct DB query filter theo `sellerProfile.isActive` là safety net. Phase 6 sẽ implement Elasticsearch deindex.

**Q: Tại sao store status history thay vì chỉ store current status?**

> A: (1) **Audit compliance** — GDPR, PCI DSS yêu cầu audit trail: ai đã làm gì với data của user, khi nào. (2) **Debugging** — "Application của seller này tại sao bị reject?" → xem history, có reason. (3) **Business intelligence** — average time từ PENDING → APPROVED là bao lâu? (4) **Dispute resolution** — seller claim "tôi không bao giờ vi phạm" → history cho thấy đã suspend 2 lần với reason cụ thể. History table là append-only (không update/delete) → Row Level Security protect khỏi manipulation (tương tự AuditLog ở Phase 0).

---

## Tổng kết Phase 4

| Component | Pattern / Decision | Lý do |
|---|---|---|
| Seller Onboarding flow | State Machine (FSM) | Prevent invalid transitions, visualizable, testable |
| Transition validation | Guard conditions trong transition config | Tập trung ở 1 chỗ, không scattered |
| Concurrent review | Optimistic locking (`updateMany` + count check) | Throughput cao hơn pessimistic lock |
| Approval side effects | Atomic transaction (profile + role + history) | No partial state, consistency guarantee |
| Event emission | Sau khi transaction commit | Tránh emit khi rollback xảy ra |
| Post-approval actions | EventEmitter + Listeners | Loose coupling, dễ thêm feature |
| Slug generation | Base + random suffix, retry 5 lần | Unique, human-readable, URL-safe |
| Status history | Append-only table | Audit trail, GDPR, dispute resolution |
| Heavy ops (email) | Ngoài transaction | Không giữ DB lock lâu |
| Idempotency | Idempotency-Key header | Tránh duplicate application khi retry |
