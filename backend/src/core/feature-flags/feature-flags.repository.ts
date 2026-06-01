import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { FeatureFlag } from './types';

@Injectable()
export class FeatureFlagsRepository {
    constructor(private readonly prisma: PrismaService) {}

    findAll(): Promise<FeatureFlag[]> {
        return this.prisma.featureFlag.findMany({ orderBy: { name: 'asc' } });
    }

    findByName(name: string): Promise<FeatureFlag | null> {
        return this.prisma.featureFlag.findUnique({ where: { name } });
    }

    create(data: {
        name: string;
        description?: string;
        enabled: boolean;
        rolloutPercentage: number;
        allowedUserIds: string[];
        allowedRoles: string[];
        clientVisible: boolean;
        killSwitch: boolean;
        createdById: string;
    }): Promise<FeatureFlag> {
        return this.prisma.featureFlag.create({
            data: {
                ...data,
                description: data.description ?? null,
                updatedById: data.createdById,
            },
        });
    }

    /**
     * Optimistic lock update.
     * Throws ConflictException if `version` mismatch (concurrent write).
     */
    async update(
        name: string,
        expectedVersion: number,
        patch: {
            description?: string | null;
            enabled?: boolean;
            rolloutPercentage?: number;
            allowedUserIds?: string[];
            allowedRoles?: string[];
            clientVisible?: boolean;
            killSwitch?: boolean;
        },
        updatedById: string,
    ): Promise<FeatureFlag> {
        const result = await this.prisma.featureFlag.updateMany({
            where: { name, version: expectedVersion },
            data: {
                ...patch,
                updatedById,
                version: { increment: 1 },
            },
        });

        if (result.count === 0) {
            const existing = await this.findByName(name);
            if (!existing) throw new NotFoundException(`Feature flag "${name}" not found`);
            throw new ConflictException(
                `Version mismatch: expected ${expectedVersion}, got ${existing.version}. Refresh và thử lại.`,
            );
        }

        const updated = await this.findByName(name);
        if (!updated) throw new NotFoundException(`Feature flag "${name}" disappeared after update`);
        return updated;
    }

    async delete(name: string): Promise<void> {
        const result = await this.prisma.featureFlag.deleteMany({ where: { name } });
        if (result.count === 0) throw new NotFoundException(`Feature flag "${name}" not found`);
    }

    /** Idempotent seed — only inserts if not exists. */
    async upsertSeed(seed: {
        name: string;
        description: string;
        enabled: boolean;
        rolloutPercentage: number;
        allowedUserIds: string[];
        allowedRoles: string[];
        clientVisible: boolean;
        killSwitch: boolean;
        systemUserId: string;
    }): Promise<void> {
        await this.prisma.featureFlag.upsert({
            where: { name: seed.name },
            create: {
                name: seed.name,
                description: seed.description,
                enabled: seed.enabled,
                rolloutPercentage: seed.rolloutPercentage,
                allowedUserIds: seed.allowedUserIds,
                allowedRoles: seed.allowedRoles,
                clientVisible: seed.clientVisible,
                killSwitch: seed.killSwitch,
                createdById: seed.systemUserId,
                updatedById: seed.systemUserId,
            },
            // Only refresh description — preserve admin runtime changes to enabled/rolloutPercentage
            update: { description: seed.description },
        });
    }
}
