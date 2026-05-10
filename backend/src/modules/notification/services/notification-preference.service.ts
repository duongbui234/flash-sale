import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import { NotificationChannel, NotificationType } from 'src/generated/prisma/client';
import { defaultEnabled } from '../mappings/default-preferences';

export interface PreferenceUpsertItem {
    type: NotificationType;
    channel: NotificationChannel;
    enabled: boolean;
}

@Injectable()
export class NotificationPreferenceService {
    constructor(private readonly prisma: PrismaService) {}

    async isEnabled(userId: string, type: NotificationType, channel: NotificationChannel): Promise<boolean> {
        const row = await this.prisma.notificationPreference.findUnique({
            where: { userId_type_channel: { userId, type, channel } },
            select: { enabled: true },
        });
        return row ? row.enabled : defaultEnabled(type, channel);
    }

    async listResolved(userId: string): Promise<Array<PreferenceUpsertItem & { isDefault: boolean }>> {
        const overrides = await this.prisma.notificationPreference.findMany({
            where: { userId },
            select: { type: true, channel: true, enabled: true },
        });
        const overrideMap = new Map(overrides.map((o) => [`${o.type}:${o.channel}`, o.enabled]));
        const result: Array<PreferenceUpsertItem & { isDefault: boolean }> = [];
        for (const t of Object.values(NotificationType)) {
            for (const c of Object.values(NotificationChannel)) {
                const key = `${t}:${c}`;
                const overridden = overrideMap.has(key);
                result.push({
                    type: t,
                    channel: c,
                    enabled: overridden ? overrideMap.get(key)! : defaultEnabled(t, c),
                    isDefault: !overridden,
                });
            }
        }
        return result;
    }

    async upsertMany(userId: string, items: PreferenceUpsertItem[]): Promise<void> {
        await this.prisma.$transaction(async (tx) => {
            for (const it of items) {
                if (it.enabled === defaultEnabled(it.type, it.channel)) {
                    await tx.notificationPreference.deleteMany({
                        where: { userId, type: it.type, channel: it.channel },
                    });
                } else {
                    await tx.notificationPreference.upsert({
                        where: { userId_type_channel: { userId, type: it.type, channel: it.channel } },
                        create: { userId, ...it },
                        update: { enabled: it.enabled },
                    });
                }
            }
        });
    }
}
