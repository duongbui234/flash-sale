import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { FeatureFlagsCache } from './feature-flags.cache';
import { FeatureFlagsRepository } from './feature-flags.repository';
import { FeatureFlagsMetrics } from './feature-flags.metrics';
import { evaluateFlag } from './feature-flags.evaluator';
import { DEFAULT_FLAGS, SYSTEM_USER_ID } from './feature-flags.defaults';
import type { EvalContext, FeatureFlag } from './types';

export type CreateFlagInput = {
    name: string;
    description?: string;
    enabled?: boolean;
    rolloutPercentage?: number;
    allowedUserIds?: string[];
    allowedRoles?: string[];
    clientVisible?: boolean;
    killSwitch?: boolean;
    createdById: string;
};

export type UpdateFlagInput = {
    description?: string | null;
    enabled?: boolean;
    rolloutPercentage?: number;
    allowedUserIds?: string[];
    allowedRoles?: string[];
    clientVisible?: boolean;
    killSwitch?: boolean;
};

@Injectable()
export class FeatureFlagsService implements OnModuleInit {
    private readonly logger = new Logger(FeatureFlagsService.name);

    constructor(
        private readonly repository: FeatureFlagsRepository,
        private readonly cache: FeatureFlagsCache,
        private readonly metrics: FeatureFlagsMetrics,
        private readonly audit: AuditService,
    ) {}

    async onModuleInit() {
        // Idempotent default flag seeding (preserves runtime admin changes).
        for (const seed of DEFAULT_FLAGS) {
            await this.repository.upsertSeed({
                name: seed.name,
                description: seed.description,
                enabled: seed.enabled,
                rolloutPercentage: seed.rolloutPercentage,
                allowedUserIds: seed.allowedUserIds ?? [],
                allowedRoles: seed.allowedRoles ?? [],
                clientVisible: seed.clientVisible ?? false,
                killSwitch: seed.killSwitch ?? false,
                systemUserId: SYSTEM_USER_ID,
            });
        }
        this.logger.log(`Seeded ${DEFAULT_FLAGS.length} default flags`);
    }

    /** Primary public API — evaluate a flag for a context. */
    async isEnabled(name: string, ctx: EvalContext = {}): Promise<boolean> {
        const flag = await this.cache.get(name);
        const decision = evaluateFlag(flag, ctx);
        this.metrics.evaluations.inc({ flag: name, decision: decision ? 'allow' : 'deny' });
        return decision;
    }

    list(): Promise<FeatureFlag[]> {
        return this.repository.findAll();
    }

    get(name: string): Promise<FeatureFlag | null> {
        return this.cache.get(name);
    }

    async create(input: CreateFlagInput): Promise<FeatureFlag> {
        const flag = await this.repository.create({
            name: input.name,
            description: input.description,
            enabled: input.enabled ?? false,
            rolloutPercentage: input.rolloutPercentage ?? 0,
            allowedUserIds: input.allowedUserIds ?? [],
            allowedRoles: input.allowedRoles ?? [],
            clientVisible: input.clientVisible ?? false,
            killSwitch: input.killSwitch ?? false,
            createdById: input.createdById,
        });

        this.audit.log({
            userId: input.createdById,
            action: 'feature_flag.created',
            entityType: 'FeatureFlag',
            entityId: flag.id,
            newValue: this.serializeFlag(flag),
        });

        await this.cache.invalidate(flag.name, flag.version, 'updated');
        return flag;
    }

    async update(
        name: string,
        expectedVersion: number,
        patch: UpdateFlagInput,
        updatedById: string,
    ): Promise<FeatureFlag> {
        const before = await this.repository.findByName(name);
        const updated = await this.repository.update(name, expectedVersion, patch, updatedById);

        this.audit.log({
            userId: updatedById,
            action: 'feature_flag.updated',
            entityType: 'FeatureFlag',
            entityId: updated.id,
            oldValue: before ? this.serializeFlag(before) : undefined,
            newValue: this.serializeFlag(updated),
        });

        // Critical alert: kill switch enabled-state toggled.
        if (updated.killSwitch && before && before.enabled !== updated.enabled) {
            this.metrics.killSwitchToggles.inc({
                flag: updated.name,
                new_state: updated.enabled ? 'enabled' : 'disabled',
            });
            this.logger.warn(`Kill switch flag "${updated.name}" toggled to ${updated.enabled} by user ${updatedById}`);
        }

        await this.cache.invalidate(updated.name, updated.version, 'updated');
        return updated;
    }

    async delete(name: string, deletedById: string): Promise<void> {
        const before = await this.repository.findByName(name);
        await this.repository.delete(name);

        if (before) {
            this.audit.log({
                userId: deletedById,
                action: 'feature_flag.deleted',
                entityType: 'FeatureFlag',
                entityId: before.id,
                oldValue: this.serializeFlag(before),
            });
            await this.cache.invalidate(name, before.version + 1, 'deleted');
        }
    }

    /** Bootstrap-friendly: evaluate all client-visible flags for one context. */
    async evaluateClientVisible(ctx: EvalContext): Promise<Record<string, boolean>> {
        const all = await this.repository.findAll();
        const result: Record<string, boolean> = {};
        for (const flag of all) {
            if (!flag.clientVisible) continue;
            result[flag.name] = evaluateFlag(flag, ctx);
            this.metrics.evaluations.inc({
                flag: flag.name,
                decision: result[flag.name] ? 'allow' : 'deny',
            });
        }
        return result;
    }

    private serializeFlag(flag: FeatureFlag): Prisma.InputJsonValue {
        return {
            id: flag.id,
            name: flag.name,
            description: flag.description,
            enabled: flag.enabled,
            rolloutPercentage: flag.rolloutPercentage,
            allowedUserIds: flag.allowedUserIds,
            allowedRoles: flag.allowedRoles,
            clientVisible: flag.clientVisible,
            killSwitch: flag.killSwitch,
            version: flag.version,
        };
    }
}
