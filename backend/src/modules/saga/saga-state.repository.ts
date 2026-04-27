import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { SagaStatus, type Prisma } from 'src/generated/prisma/client';

// ============================================================================
// SagaStateRepository — CRUD cho saga_states bảng.
//
// Phase 7: chỉ dùng start() cho saga "OrderPlaced".
// Phase 8: thêm advance() (payment_charged) + compensate() (payment_failed → release stock).
// Phase 9: thêm advance() (flash_sale_verified).
//
// Pattern Saga Orchestrator (Chris Richardson):
//   - INSERT row khi saga bắt đầu (status=RUNNING, currentStep="order_placed")
//   - UPDATE completedSteps[] mỗi step xong + advance currentStep
//   - status=COMPLETED khi tất cả steps xong
//   - status=COMPENSATING khi 1 step fail → walk completedSteps[] ngược + invoke compensation
// ============================================================================

interface StartSagaParams {
    sagaType: string; // "OrderPlaced" | "FlashSaleCheckout" | ...
    aggregateId: string; // UUID — orderId
    currentStep: string; // first step name
    payload: Record<string, unknown>;
}

interface AdvanceSagaParams {
    sagaId: string;
    completedStep: string;
    nextStep: string;
    payload?: Record<string, unknown>; // optional: merge thêm vào payload
}

@Injectable()
export class SagaStateRepository {
    private readonly logger = new Logger(SagaStateRepository.name);

    constructor(private readonly prisma: PrismaService) {}

    /** Start saga — INSERT row mới với status=RUNNING. */
    async start(params: StartSagaParams): Promise<{ id: string }> {
        const saga = await this.prisma.sagaState.create({
            data: {
                sagaType: params.sagaType,
                aggregateId: params.aggregateId,
                currentStep: params.currentStep,
                payload: params.payload as Prisma.InputJsonValue,
                status: SagaStatus.RUNNING,
                completedSteps: [],
                compensations: [],
            },
            select: { id: true },
        });
        this.logger.log(
            `Saga started: type=${params.sagaType} aggregate=${params.aggregateId} step=${params.currentStep} sagaId=${saga.id}`,
        );
        return saga;
    }

    /** Advance saga — append completedStep, set currentStep mới, optionally merge payload. */
    async advance(params: AdvanceSagaParams): Promise<void> {
        const existing = await this.prisma.sagaState.findUnique({
            where: { id: params.sagaId },
            select: { completedSteps: true, payload: true },
        });
        if (!existing) {
            this.logger.warn(`Saga ${params.sagaId} không tồn tại — skip advance`);
            return;
        }

        const mergedPayload = params.payload
            ? { ...(existing.payload as object), ...params.payload }
            : existing.payload;

        await this.prisma.sagaState.update({
            where: { id: params.sagaId },
            data: {
                completedSteps: [...existing.completedSteps, params.completedStep],
                currentStep: params.nextStep,
                payload: mergedPayload as Prisma.InputJsonValue,
            },
        });
    }

    /** Mark saga COMPLETED — không còn step nào. */
    async complete(sagaId: string, finalStep: string): Promise<void> {
        const existing = await this.prisma.sagaState.findUnique({
            where: { id: sagaId },
            select: { completedSteps: true },
        });
        if (!existing) return;

        await this.prisma.sagaState.update({
            where: { id: sagaId },
            data: {
                completedSteps: [...existing.completedSteps, finalStep],
                status: SagaStatus.COMPLETED,
                completedAt: new Date(),
            },
        });
    }

    /** Mark saga FAILED — không recover được. Phase 14 wire alerting. */
    async fail(sagaId: string, error: string): Promise<void> {
        await this.prisma.sagaState.update({
            where: { id: sagaId },
            data: {
                status: SagaStatus.FAILED,
                lastError: error,
            },
        });
    }

    /** Record compensation step — append vào compensations[]. */
    async recordCompensation(sagaId: string, compensationStep: string): Promise<void> {
        const existing = await this.prisma.sagaState.findUnique({
            where: { id: sagaId },
            select: { compensations: true },
        });
        if (!existing) return;

        await this.prisma.sagaState.update({
            where: { id: sagaId },
            data: {
                compensations: [...existing.compensations, compensationStep],
                status: SagaStatus.COMPENSATING,
            },
        });
    }

    /** Find saga by aggregateId — dùng cho query/debug. */
    async findByAggregate(sagaType: string, aggregateId: string) {
        return this.prisma.sagaState.findFirst({
            where: { sagaType, aggregateId },
            orderBy: { startedAt: 'desc' },
        });
    }
}
