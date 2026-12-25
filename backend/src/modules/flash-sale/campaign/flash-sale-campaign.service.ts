import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Prisma, FlashSaleCampaignStatus } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { AuditService } from '@core/audit/audit.service';
import { OUTBOX_AGGREGATE_TYPES } from '@modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { FLASH_SALE_ROUTING_KEYS } from '@modules/flash-sale/constants/flash-sale-events';
import { INVENTORY_ROUTING_KEYS } from '@modules/stock/constants/inventory-events';

import { FlashSaleCampaignRepository, type CampaignWithItems } from './flash-sale-campaign.repository';
import { CreateCampaignDto, UpdateCampaignDto } from '../dto/create-campaign.dto';
import { AddItemsDto } from '../dto/add-items.dto';
import {
    CampaignNotFoundException,
    FlashSalePriceInvalidException,
    FlashSaleScheduleTooSoonException,
    FlashSaleStockInsufficientException,
} from '../exceptions/flash-sale.exceptions';
import { FLASH_SALE_JOB, FLASH_SALE_QUEUE, MIN_SCHEDULE_LEAD_MS, PRE_WARM_OFFSET_MS } from '../flash-sale.constants';
import { FlashSaleRedisKeys } from '../helpers/flash-sale-redis-keys';
import { assertFlashSaleCampaignTransition } from '../helpers/flash-sale-state-machine';
import { FlashSaleInventorySyncService } from '../order/flash-sale-inventory-sync.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ============================================================================
// FlashSaleCampaignService — admin lifecycle (CRUD + schedule + cancel) + read.
//
// Schedule logic:
//   1. Validate transition (state machine)
//   2. Validate startTime - now ≥ MIN_SCHEDULE_LEAD_MS (5 phút)
//   3. UPDATE status DRAFT → SCHEDULED
//   4. Enqueue 3 BullMQ jobs với jobId deterministic:
//        - prewarm:{id}     delay = (startTime - PRE_WARM_OFFSET_MS) - now
//        - activate:{id}    delay = startTime - now
//        - end:{id}         delay = endTime - now
//      jobId deduplicate → admin schedule 2 lần không tạo job duplicate.
//
// addItems / removeItem chỉ được phép khi status = DRAFT. Inventory pre-allocation:
//   - addItems: deduct flashSaleStock, increment flashSaleReserved (atomic per SKU)
//   - removeItem: reverse
//   Reconciliation cuối campaign sẽ release unsold về totalStock.
//
// Mọi thao tác ghi khoá dòng campaign TRƯỚC rồi mới đọc status + items (lockCampaign).
// Đọc ngoài tx thì hai admin bấm cùng lúc đều thấy trạng thái cũ và trả kho hai lần.
// Thứ tự khoá chung với mua/đối soát/trả hàng: campaign → item → inventory.
// ============================================================================

@Injectable()
export class FlashSaleCampaignService {
    private readonly logger = new Logger(FlashSaleCampaignService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly repo: FlashSaleCampaignRepository,
        private readonly redisService: RedisService,
        private readonly auditService: AuditService,
        private readonly outbox: OutboxWriterService,
        private readonly inventorySync: FlashSaleInventorySyncService,
        @InjectQueue(FLASH_SALE_QUEUE) private readonly flashSaleQueue: Queue,
    ) {}

    /**
     * Khoá dòng campaign (`FOR UPDATE`) rồi đọc lại campaign + items trong cùng tx.
     *
     * Phải đọc SAU khoá: READ COMMITTED cho câu đọc đó thấy đúng dữ liệu mà lượt giữ khoá trước
     * vừa COMMIT.
     *
     * Đã rời DRAFT/SCHEDULED thì không quay lại nữa và mọi thao tác ở đây đều từ chối → trả luôn,
     * khỏi khoá: lúc đang bán, FOR UPDATE phải xếp sau mọi lượt mua đang giữ FOR SHARE.
     *
     * @throws {CampaignNotFoundException} campaign không tồn tại
     */
    private async lockCampaign(tx: Prisma.TransactionClient, campaignId: string): Promise<CampaignWithItems> {
        const seen = await this.repo.findByIdInTx(tx, campaignId);
        if (!seen) throw new CampaignNotFoundException(campaignId);
        if (seen.status !== FlashSaleCampaignStatus.DRAFT && seen.status !== FlashSaleCampaignStatus.SCHEDULED) {
            return seen;
        }

        await this.inventorySync.lockCampaignStatus(tx, campaignId, 'update');
        const campaign = await this.repo.findByIdInTx(tx, campaignId);
        if (!campaign) throw new CampaignNotFoundException(campaignId);
        return campaign;
    }

    // ── ADMIN: Create campaign ────────────────────────────────────────

    /**
     * Tạo Flash Sale campaign mới với status DRAFT.
     *
     * Sau bước này admin còn phải:
     *   1. POST /:id/items để thêm SKU + giá flash + stock allocate.
     *   2. POST /:id/schedule để chuyển DRAFT → SCHEDULED + enqueue BullMQ jobs.
     *
     * Validate ở 2 layer:
     *   - DTO (zod tương đương qua class-validator): slug kebab-case, time là ISO 8601.
     *   - Service: startTime < endTime (cross-field, không thể CHECK constraint DB
     *     vì DB CHECK chỉ thấy 1 row).
     *   - DB: P2002 unique constraint trên slug → wrap ConflictException.
     *
     * @param adminId - UserId của admin tạo (lưu vào `createdBy` cho audit)
     * @param dto - {@link CreateCampaignDto}: name, slug, startTime, endTime, queue config
     * @returns FlashSaleCampaign vừa tạo (status DRAFT, items rỗng)
     * @throws {BadRequestException} nếu startTime >= endTime
     * @throws {ConflictException} nếu slug duplicate (P2002)
     */
    async create(adminId: string, dto: CreateCampaignDto) {
        const start = dto.startTime;
        const end = dto.endTime;

        if (start.getTime() >= end.getTime()) {
            throw new BadRequestException({
                code: 'FLASH_SALE_INVALID_TIME_RANGE',
                message: 'startTime phải nhỏ hơn endTime',
            });
        }

        try {
            const campaign = await this.prisma.flashSaleCampaign.create({
                data: {
                    name: dto.name,
                    slug: dto.slug,
                    startTime: start,
                    endTime: end,
                    status: FlashSaleCampaignStatus.DRAFT,
                    maxUserPerSku: dto.maxUserPerSku ?? 1,
                    queueBatchSize: dto.queueBatchSize ?? 50,
                    queueIntervalMs: dto.queueIntervalMs ?? 5000,
                    createdBy: adminId,
                },
            });

            this.auditService.log({
                userId: adminId,
                action: 'flash_sale.campaign.created',
                entityType: 'FlashSaleCampaign',
                entityId: campaign.id,
                newValue: {
                    slug: campaign.slug,
                    startTime: start.toISOString(),
                    endTime: end.toISOString(),
                },
            });

            return campaign;
        } catch (err) {
            if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                throw new ConflictException({
                    code: 'FLASH_SALE_SLUG_DUPLICATE',
                    slug: dto.slug,
                    message: `Slug "${dto.slug}" đã tồn tại`,
                });
            }
            throw err;
        }
    }

    // ── ADMIN: Update DRAFT campaign metadata ─────────────────────────

    /**
     * Sửa metadata campaign — CHỈ áp dụng khi status DRAFT.
     *
     * Tại sao chỉ DRAFT? Vì sau khi schedule, BullMQ jobs đã enqueue với delay tính theo
     * startTime/endTime hiện tại. Nếu cho phép sửa thời gian sau schedule → jobs fire sai
     * thời điểm. Thay vì xử lý phức tạp (cancel + re-enqueue), em ép admin cancel campaign
     * + tạo mới.
     *
     * Partial update — chỉ field nào có trong dto mới apply (undefined skip).
     *
     * @param campaignId - UUID campaign
     * @param dto - {@link UpdateCampaignDto}: tất cả field optional
     * @returns FlashSaleCampaign sau update
     * @throws {CampaignNotFoundException} nếu campaign không tồn tại
     * @throws {BadRequestException} nếu status ≠ DRAFT, hoặc startTime/endTime sau update invalid
     */
    async update(campaignId: string, dto: UpdateCampaignDto) {
        return this.prisma.$transaction(async (tx) => {
            const campaign = await this.lockCampaign(tx, campaignId);

            if (campaign.status !== FlashSaleCampaignStatus.DRAFT) {
                throw new BadRequestException({
                    code: 'FLASH_SALE_UPDATE_NOT_DRAFT',
                    currentStatus: campaign.status,
                    message: 'Chỉ campaign DRAFT mới sửa được',
                });
            }

            const data: Prisma.FlashSaleCampaignUpdateInput = {};
            if (dto.name !== undefined) data.name = dto.name;
            if (dto.startTime !== undefined) data.startTime = dto.startTime;
            if (dto.endTime !== undefined) data.endTime = dto.endTime;
            if (dto.maxUserPerSku !== undefined) data.maxUserPerSku = dto.maxUserPerSku;
            if (dto.queueBatchSize !== undefined) data.queueBatchSize = dto.queueBatchSize;
            if (dto.queueIntervalMs !== undefined) data.queueIntervalMs = dto.queueIntervalMs;

            const updated = await tx.flashSaleCampaign.update({
                where: { id: campaignId },
                data,
            });

            if (updated.startTime.getTime() >= updated.endTime.getTime()) {
                throw new BadRequestException({
                    code: 'FLASH_SALE_INVALID_TIME_RANGE',
                    message: 'startTime phải nhỏ hơn endTime',
                });
            }

            return updated;
        });
    }

    // ── ADMIN: Add items + pre-allocate inventory ─────────────────────

    /**
     * Thêm 1 hoặc nhiều SKU vào campaign + đặt chỗ kho riêng cho flash sale.
     *
     * Đây là bước **pre-allocate inventory** — tách rõ "kho thường" và "kho flash":
     *   - Trước: `flashSaleStock=B`, `flashSaleReserved=0` (B = budget admin set sẵn cho SKU).
     *   - Sau: `flashSaleStock=B-A`, `flashSaleReserved=A` (A = allocatedStock dto truyền).
     *
     * Lý do tách kho: lúc campaign chạy, buyer mua thường vẫn thấy `totalStock - reservedStock`
     * không đổi → không "tranh hàng" với buyer flash sale.
     *
     * Mỗi item validate 3 lần:
     *   1. SKU tồn tại (`tx.productSku.findUnique`).
     *   2. `flashPrice > 0 && flashPrice < sku.price` — phải rẻ hơn giá gốc.
     *   3. `flashSaleStock >= allocatedStock` — đủ budget.
     *
     * Toàn bộ chạy trong 1 `$transaction` — fail giữa chừng → rollback hết, invariant không vỡ.
     *
     * @param campaignId - UUID campaign (phải DRAFT)
     * @param dto - {@link AddItemsDto}: `{ items: [{ skuId, flashSalePrice, allocatedStock }] }`
     * @returns Mảng FlashSaleItem vừa tạo
     * @throws {BadRequestException} status ≠ DRAFT, hoặc SKU không tồn tại
     * @throws {FlashSalePriceInvalidException} giá flash ≥ giá gốc
     * @throws {FlashSaleStockInsufficientException} budget không đủ allocate
     * @throws {ConflictException} P2002 — SKU đã có trong campaign (`@@unique([campaignId, skuId])`)
     */
    async addItems(campaignId: string, dto: AddItemsDto) {
        // Tx: với mỗi item — validate price < ProductSku.price, deduct flashSaleStock,
        // increment flashSaleReserved, INSERT FlashSaleItem.
        return this.prisma.$transaction(async (tx) => {
            const campaign = await this.lockCampaign(tx, campaignId);
            if (campaign.status !== FlashSaleCampaignStatus.DRAFT) {
                throw new BadRequestException({
                    code: 'FLASH_SALE_ADD_ITEMS_NOT_DRAFT',
                    currentStatus: campaign.status,
                    message: 'Chỉ thêm items khi campaign đang DRAFT',
                });
            }

            const created = [];

            for (const input of dto.items) {
                const sku = await tx.productSku.findUnique({ where: { id: input.skuId } });

                if (!sku) {
                    throw new BadRequestException({
                        code: 'FLASH_SALE_SKU_NOT_FOUND',
                        skuId: input.skuId,
                        message: `Không tìm thấy SKU ${input.skuId}`,
                    });
                }

                const flashPrice = new Prisma.Decimal(input.flashSalePrice);
                if (flashPrice.lte(0) || flashPrice.gte(sku.price)) {
                    throw new FlashSalePriceInvalidException(input.skuId);
                }

                // Atomic deduct + reserve. Điều kiện nằm trong UPDATE: hai campaign lấy cùng một
                // ngân sách thì bên sau thấy số đã trừ, không trừ quá.
                const deducted = await tx.inventory.updateMany({
                    where: { skuId: input.skuId, flashSaleStock: { gte: input.allocatedStock } },
                    data: {
                        flashSaleStock: { decrement: input.allocatedStock },
                        flashSaleReserved: { increment: input.allocatedStock },
                        isFlashSale: true,
                    },
                });
                if (deducted.count === 0) {
                    const inv = await tx.inventory.findUnique({
                        where: { skuId: input.skuId },
                        select: { flashSaleStock: true },
                    });
                    throw new FlashSaleStockInsufficientException(
                        input.skuId,
                        input.allocatedStock,
                        inv?.flashSaleStock ?? 0,
                    );
                }

                // Phase 5.6 — inventory.changed cho product-view (isFlashSale flag flip).
                await this.outbox.writeEvent(tx, {
                    aggregateType: OUTBOX_AGGREGATE_TYPES.INVENTORY,
                    aggregateId: input.skuId,
                    eventType: INVENTORY_ROUTING_KEYS.CHANGED,
                    payload: { skuId: input.skuId, productId: sku.productId },
                });

                try {
                    const item = await tx.flashSaleItem.create({
                        data: {
                            campaignId,
                            skuId: input.skuId,
                            flashSalePrice: flashPrice,
                            allocatedStock: input.allocatedStock,
                        },
                    });
                    created.push(item);

                    // Phase 5.6 — flash_sale.item.added per item cho product-view.
                    await this.outbox.writeEvent(tx, {
                        aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_ITEM,
                        aggregateId: input.skuId,
                        eventType: FLASH_SALE_ROUTING_KEYS.ITEM_ADDED,
                        payload: {
                            campaignId,
                            skuId: input.skuId,
                            productId: sku.productId,
                        },
                    });
                } catch (err) {
                    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                        throw new ConflictException({
                            code: 'FLASH_SALE_ITEM_DUPLICATE',
                            skuId: input.skuId,
                            message: `SKU ${input.skuId} đã có trong campaign`,
                        });
                    }
                    throw err;
                }
            }

            return created;
        });
    }

    /**
     * Xoá 1 item khỏi campaign + hoàn budget kho — reverse hoàn toàn `addItems` cho item đó.
     *
     * Reverse logic của `addItems`:
     *   - `flashSaleStock` += allocatedStock (hoàn budget).
     *   - `flashSaleReserved` -= allocatedStock (clear đặt chỗ).
     *   - DELETE FlashSaleItem.
     *
     * Cả 3 trong 1 `$transaction` — không cho rò rỉ "kho ma" (reserved tăng nhưng item đã xoá).
     *
     * @param campaignId - UUID campaign (phải DRAFT)
     * @param itemId - UUID FlashSaleItem cần xoá
     * @throws {CampaignNotFoundException} campaign không tồn tại
     * @throws {BadRequestException} status ≠ DRAFT hoặc item không thuộc campaign
     */
    async removeItem(campaignId: string, itemId: string) {
        await this.prisma.$transaction(async (tx) => {
            const campaign = await this.lockCampaign(tx, campaignId);

            if (campaign.status !== FlashSaleCampaignStatus.DRAFT) {
                throw new BadRequestException({
                    code: 'FLASH_SALE_REMOVE_ITEM_NOT_DRAFT',
                    currentStatus: campaign.status,
                    message: 'Chỉ xoá items khi campaign đang DRAFT',
                });
            }

            const item = campaign.items.find((i) => i.id === itemId);
            if (!item) {
                throw new BadRequestException({
                    code: 'FLASH_SALE_ITEM_NOT_FOUND',
                    itemId,
                    message: `Không tìm thấy item ${itemId} trong campaign`,
                });
            }

            // Look up productId từ sku để emit event với context đầy đủ.
            const sku = await tx.productSku.findUniqueOrThrow({
                where: { id: item.skuId },
                select: { productId: true },
            });

            await tx.inventory.update({
                where: { skuId: item.skuId },
                data: {
                    flashSaleStock: { increment: item.allocatedStock },
                    flashSaleReserved: { decrement: item.allocatedStock },
                },
            });
            // Phase 5.6 — inventory.changed cho product-view.
            await this.outbox.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.INVENTORY,
                aggregateId: item.skuId,
                eventType: INVENTORY_ROUTING_KEYS.CHANGED,
                payload: { skuId: item.skuId, productId: sku.productId },
            });

            await tx.flashSaleItem.delete({ where: { id: item.id } });
            // Phase 5.6 — flash_sale.item.removed cho product-view.
            await this.outbox.writeEvent(tx, {
                aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_ITEM,
                aggregateId: item.skuId,
                eventType: FLASH_SALE_ROUTING_KEYS.ITEM_REMOVED,
                payload: {
                    campaignId,
                    skuId: item.skuId,
                    productId: sku.productId,
                },
            });
        });
    }

    // ── ADMIN: Schedule campaign ──────────────────────────────────────

    /**
     * Lên lịch chạy campaign — chuyển DRAFT → SCHEDULED + enqueue 3 BullMQ delayed jobs.
     *
     * 3 jobs với `jobId` deterministic (= dedup nếu admin click 2 lần):
     *   - `prewarm:{id}`  — fire tại `startTime - 5min`. Đẩy data vào Redis.
     *   - `activate:{id}` — fire tại `startTime`. Đổi DB status ACTIVE + start repeatable worker.
     *   - `end:{id}`      — fire tại `endTime`. Trigger reconcile + cleanup.
     *
     * Validate trước enqueue:
     *   - State machine: DRAFT → SCHEDULED valid (không cho re-schedule).
     *   - `items.length > 0` — campaign rỗng schedule vô nghĩa.
     *   - `startTime - now > 5min` — đảm bảo prewarm job có delay > 0 (delay âm = fire ngay,
     *     không kịp DB commit SCHEDULED → race condition).
     *
     * @param campaignId - UUID campaign (DRAFT)
     * @returns `{ campaignId, status: SCHEDULED }`
     * @throws {CampaignNotFoundException}
     * @throws {BadRequestException} state machine invalid hoặc items rỗng
     * @throws {FlashSaleScheduleTooSoonException} thời gian quá gần (< 5min)
     */
    async schedule(campaignId: string) {
        const delays = await this.prisma.$transaction(async (tx) => {
            const campaign = await this.lockCampaign(tx, campaignId);

            assertFlashSaleCampaignTransition(campaign.status, FlashSaleCampaignStatus.SCHEDULED);

            if (campaign.items.length === 0) {
                throw new BadRequestException({
                    code: 'FLASH_SALE_NO_ITEMS',
                    message: 'Campaign phải có ít nhất 1 item trước khi schedule',
                });
            }

            const now = Date.now();
            const startMs = campaign.startTime.getTime();
            const endMs = campaign.endTime.getTime();

            if (startMs - now < MIN_SCHEDULE_LEAD_MS) {
                throw new FlashSaleScheduleTooSoonException(MIN_SCHEDULE_LEAD_MS / 60_000);
            }

            // Enqueue TRƯỚC, flip status SAU. Lý do: nếu queue.add throw (BullMQ validation
            // fail, Redis unreachable...) mà status đã SCHEDULED thì campaign zombie —
            // không có job nào fire, mà state machine cấm re-schedule. Thứ tự đảo này
            // đảm bảo: enqueue fail → status vẫn DRAFT → admin retry sạch.
            // Lượt trước hỏng giữa chừng (Redis đứng, tx hết giờ) có thể để lại job. BullMQ bỏ qua
            // `add` trùng jobId nên phải gỡ trước, nếu không job cũ chạy theo giờ cũ. Đang giữ khoá
            // và còn DRAFT thì mọi job cùng id đều là rác.
            await this.removeScheduledJobs(campaignId);

            const preWarmDelay = startMs - PRE_WARM_OFFSET_MS - now;
            const activateDelay = startMs - now;
            const endDelay = endMs - now;

            await this.flashSaleQueue.add(
                FLASH_SALE_JOB.PRE_WARM,
                { campaignId },
                { jobId: `prewarm-${campaignId}`, delay: preWarmDelay, removeOnComplete: 100 },
            );
            await this.flashSaleQueue.add(
                FLASH_SALE_JOB.ACTIVATE,
                { campaignId },
                { jobId: `activate-${campaignId}`, delay: activateDelay, removeOnComplete: 100 },
            );
            await this.flashSaleQueue.add(
                FLASH_SALE_JOB.END,
                { campaignId },
                { jobId: `end-${campaignId}`, delay: endDelay, removeOnComplete: 100 },
            );

            await tx.flashSaleCampaign.update({
                where: { id: campaignId },
                data: { status: FlashSaleCampaignStatus.SCHEDULED },
            });

            return { preWarmDelay, activateDelay, endDelay };
        });

        this.auditService.log({
            action: 'flash_sale.campaign.scheduled',
            entityType: 'FlashSaleCampaign',
            entityId: campaignId,
            newValue: delays,
        });

        return { campaignId, status: FlashSaleCampaignStatus.SCHEDULED };
    }

    // ── ADMIN: Cancel ─────────────────────────────────────────────────

    /**
     * Huỷ campaign — chỉ áp dụng khi DRAFT hoặc SCHEDULED (chưa pre-warm).
     *
     * Tại sao không cho cancel khi PRE_WARMING/ACTIVE? Vì lúc đó stock đã ở Redis,
     * có thể có user đang trong queue / đang checkout / đã mua. Cancel sẽ phải:
     *   1. Cleanup Redis (hủy queue → user mất chỗ).
     *   2. Refund mọi order vừa tạo (chưa support — đẩy phase 8.10 refund).
     * → Phức tạp + business risk cao. Phase 9 v1 không hỗ trợ.
     *
     * Khi cancel:
     *   - Reverse inventory: hoàn `flashSaleStock` + clear `flashSaleReserved` cho mọi item.
     *   - DB status → CANCELLED.
     *   - Best-effort remove 3 BullMQ delayed jobs theo jobId pattern.
     *
     * @param campaignId - UUID campaign
     * @returns `{ campaignId, status: CANCELLED }`
     * @throws {BadRequestException} state machine invalid (vd ACTIVE → CANCELLED)
     */
    async cancel(campaignId: string) {
        // Reverse Inventory pre-allocation + xoá BullMQ jobs.
        await this.prisma.$transaction(async (tx) => {
            const campaign = await this.lockCampaign(tx, campaignId);
            assertFlashSaleCampaignTransition(campaign.status, FlashSaleCampaignStatus.CANCELLED);

            // Look up productId map 1 lần để emit inventory.changed + item.removed.
            const skuIds = campaign.items.map((i) => i.skuId);
            const skus = await tx.productSku.findMany({
                where: { id: { in: skuIds } },
                select: { id: true, productId: true },
            });
            const productIdBySku = new Map(skus.map((s) => [s.id, s.productId]));

            for (const item of campaign.items) {
                await tx.inventory.update({
                    where: { skuId: item.skuId },
                    data: {
                        flashSaleStock: { increment: item.allocatedStock },
                        flashSaleReserved: { decrement: item.allocatedStock },
                    },
                });
                // Phase 5.6 — emit inventory.changed + flash_sale.item.removed cho
                // product-view (cancel reverts pre-allocation → snapshot phải refresh).
                const productId = productIdBySku.get(item.skuId);
                if (productId) {
                    await this.outbox.writeEvent(tx, {
                        aggregateType: OUTBOX_AGGREGATE_TYPES.INVENTORY,
                        aggregateId: item.skuId,
                        eventType: INVENTORY_ROUTING_KEYS.CHANGED,
                        payload: { skuId: item.skuId, productId },
                    });
                    await this.outbox.writeEvent(tx, {
                        aggregateType: OUTBOX_AGGREGATE_TYPES.FLASH_SALE_ITEM,
                        aggregateId: item.skuId,
                        eventType: FLASH_SALE_ROUTING_KEYS.ITEM_REMOVED,
                        payload: {
                            campaignId,
                            skuId: item.skuId,
                            productId,
                        },
                    });
                }
            }
            await tx.flashSaleCampaign.update({
                where: { id: campaignId },
                data: { status: FlashSaleCampaignStatus.CANCELLED },
            });
        });

        // Best-effort cleanup BullMQ — không throw nếu fail (đã transition rồi).
        await this.removeScheduledJobs(campaignId).catch((err) =>
            this.logger.warn(`Failed to remove BullMQ jobs cho campaign ${campaignId}: ${(err as Error).message}`),
        );

        this.auditService.log({
            action: 'flash_sale.campaign.cancelled',
            entityType: 'FlashSaleCampaign',
            entityId: campaignId,
        });

        return { campaignId, status: FlashSaleCampaignStatus.CANCELLED };
    }

    /**
     * Xoá 3 BullMQ delayed jobs (prewarm/activate/end) — khi huỷ, và trước khi schedule xếp job mới.
     *
     * `getJob(jobId)` trả về Job hoặc undefined nếu job đã hoàn thành/bị xoá. `job.remove()`
     * an toàn gọi 1 lần — gọi lại trên job đã remove sẽ throw, nhưng caller (cancel) đã
     * `.catch()` toàn bộ thành warn log.
     *
     * @param campaignId - UUID campaign
     */
    private async removeScheduledJobs(campaignId: string): Promise<void> {
        const jobIds = [`prewarm-${campaignId}`, `activate-${campaignId}`, `end-${campaignId}`];
        for (const id of jobIds) {
            const job = await this.flashSaleQueue.getJob(id);
            if (job) await job.remove();
        }
    }

    // ── PUBLIC reads ──────────────────────────────────────────────────

    /**
     * List campaigns sắp tới + đang chạy — convenience method cho buyer trang `/flash-sale`.
     *
     * Lọc status IN (SCHEDULED, PRE_WARMING, ACTIVE). Không bao gồm DRAFT (chưa publish)
     * hay ENDED/CANCELLED (đã đóng).
     *
     * @param limit - Max records (default 20)
     * @returns Mảng campaigns với items inline, sort theo `startTime` ASC
     */
    listActive(limit = 20) {
        return this.repo.list({
            statuses: [
                FlashSaleCampaignStatus.SCHEDULED,
                FlashSaleCampaignStatus.PRE_WARMING,
                FlashSaleCampaignStatus.ACTIVE,
            ],
            limit,
        });
    }

    /**
     * List generic — admin dashboard dùng để filter theo status (Live/Draft/Finished).
     *
     * Không filter mặc định nào — caller phải truyền `statuses` rõ ràng.
     *
     * @param params.statuses - Mảng status cần filter (vd `[DRAFT]`, `[ENDED, CANCELLED]`)
     * @param params.limit - Max records, default 50 trong repository
     * @returns Mảng campaigns sort `startTime` ASC
     */
    list(params: { statuses?: FlashSaleCampaignStatus[]; limit?: number }) {
        return this.repo.list(params);
    }

    /**
     * Lấy chi tiết campaign theo id hoặc slug — public endpoint cho buyer.
     *
     * Smart stock source:
     *   - Nếu campaign ACTIVE → đọc `remaining stock` từ Redis (realtime, đã DECRBY).
     *   - Nếu khác → đọc từ DB `soldCount` (snapshot cuối cùng sau reconcile).
     *
     * Pipeline GET nhiều stock keys cùng lúc → 1 round-trip Redis. Trả `stockSource` field
     * trong response để FE biết "đang xem realtime hay snapshot".
     *
     * @param idOrSlug - UUID hoặc slug kebab-case (vd "flash-sale-12-12")
     * @returns Campaign với items có thêm `remainingStock` (nếu ACTIVE) + `stockSource: 'redis' | 'db'`
     * @throws {CampaignNotFoundException} không tìm thấy ở cả id lẫn slug
     */
    async getDetail(idOrSlug: string) {
        // Prisma findUnique({ where: { id } }) THROW khi input không match UUID format
        // (Postgres `invalid input syntax for type uuid`) thay vì return null. Phải
        // detect format trước để pick đúng lookup, tránh exception lan thành 500.
        const isUuid = UUID_RE.test(idOrSlug);
        const campaign = isUuid ? await this.repo.findById(idOrSlug) : await this.repo.findBySlug(idOrSlug);
        if (!campaign) throw new CampaignNotFoundException(idOrSlug);

        if (campaign.status !== FlashSaleCampaignStatus.ACTIVE) {
            return { ...campaign, stockSource: 'db' as const };
        }

        const redis = this.redisService.getClient();
        const pipeline = redis.pipeline();
        for (const item of campaign.items) {
            pipeline.get(FlashSaleRedisKeys.stock(campaign.id, item.skuId));
        }
        const results = await pipeline.exec();

        const itemsWithStock = campaign.items.map((item, idx) => {
            const raw = results?.[idx]?.[1];
            const remaining = raw !== null && raw !== undefined ? Number(raw) : 0;
            return { ...item, remainingStock: remaining };
        });

        return { ...campaign, items: itemsWithStock, stockSource: 'redis' as const };
    }
}
