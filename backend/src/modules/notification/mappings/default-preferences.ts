import { NotificationChannel, NotificationType } from 'src/generated/prisma/client';

const DEFAULT_OFF: Array<[NotificationType, NotificationChannel]> = [
    ['FLASH_SALE_REMINDER', 'EMAIL'],
    ['REVIEW_REMINDER', 'EMAIL'],
];

export function defaultEnabled(type: NotificationType, channel: NotificationChannel): boolean {
    return !DEFAULT_OFF.some(([t, c]) => t === type && c === channel);
}
