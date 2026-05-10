'use client';

import { Bell } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useUnreadCount } from '../hooks/useUnreadCount';
import { NotificationDropdown } from './NotificationDropdown';

export function NotificationBell() {
    const { data: count = 0 } = useUnreadCount();

    return (
        <Popover>
            <PopoverTrigger
                className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'relative')}
                aria-label="Thông báo"
            >
                <Bell className="h-5 w-5" />
                {count > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[1rem] items-center justify-center
                                     rounded-full bg-destructive px-1 text-[10px] font-medium text-destructive-foreground">
                        {count > 99 ? '99+' : count}
                    </span>
                )}
            </PopoverTrigger>
            <PopoverContent align="end" className="p-0">
                <NotificationDropdown />
            </PopoverContent>
        </Popover>
    );
}
