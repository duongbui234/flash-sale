'use client';

import { useEffect, useState } from 'react';

/**
 * Local countdown — picks the next session boundary (20:00 or 22:00).
 * Pure client clock, no backend dependency. Refreshes every second.
 */
export function useCountdownToNextSession() {
    const [now, setNow] = useState<Date | null>(null);

    useEffect(() => {
        setNow(new Date());
        const id = setInterval(() => setNow(new Date()), 1000);
        return () => clearInterval(id);
    }, []);

    const target = (() => {
        if (!now) return null;
        const d = new Date(now);
        d.setSeconds(0, 0);
        const h = d.getHours();
        const m = d.getMinutes();
        if (h < 20 || (h === 20 && m === 0)) {
            d.setHours(20, 0, 0, 0);
        } else if (h < 22 || (h === 22 && m === 0)) {
            d.setHours(22, 0, 0, 0);
        } else {
            d.setDate(d.getDate() + 1);
            d.setHours(20, 0, 0, 0);
        }
        return d;
    })();

    const diffMs = now && target ? Math.max(0, target.getTime() - now.getTime()) : 0;
    const days = Math.floor(diffMs / 86_400_000);
    const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);
    const minutes = Math.floor((diffMs % 3_600_000) / 60_000);
    const seconds = Math.floor((diffMs % 60_000) / 1000);

    const fmtHM = (d: Date | null) =>
        d ? `${d.getHours().toString().padStart(2, '0')}:00` : '--:--';

    return {
        label: fmtHM(target),
        dayLabel: target
            ? target.toLocaleDateString('vi-VN', {
                  weekday: 'long',
                  day: '2-digit',
                  month: 'long',
              })
            : 'Đang đồng bộ lịch',
        cells: [
            { label: 'Ngày', value: days },
            { label: 'Giờ', value: hours },
            { label: 'Phút', value: minutes },
            { label: 'Giây', value: seconds },
        ],
    };
}
