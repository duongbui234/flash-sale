// Notifications Module — Public API
export { NotificationBell } from './components/NotificationBell';
export { NotificationDropdown } from './components/NotificationDropdown';
export { NotificationItem } from './components/NotificationItem';
export { useNotifications, useMarkRead, useMarkAllRead } from './hooks/useNotifications';
export { useUnreadCount } from './hooks/useUnreadCount';
export { notificationService } from './services/notification.service';
export type { Notification, NotificationType, NotificationChannel, NotificationPage } from './types/notification.types';
