'use client';

import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
    const id = setInterval(onChange, 1000);
    return () => clearInterval(id);
}

const getSnapshot = () => Math.floor(Date.now() / 1000) * 1000;
const getServerSnapshot = () => null;

export function useCurrentTime() {
    return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
