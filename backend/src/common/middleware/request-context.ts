import { AsyncLocalStorage } from 'async_hooks';

interface ContextData {
    correlationId: string;
    userId?: string;
    userRole?: string;
    ip: string;
    userAgent: string;
    startTime: number;
}

const asyncLocalStorage = new AsyncLocalStorage<ContextData>();

export class RequestContext {
    static run(data: ContextData, callback: () => void): void {
        asyncLocalStorage.run(data, callback);
    }

    static get(): ContextData | undefined {
        return asyncLocalStorage.getStore();
    }

    static getCorrelationId(): string {
        return this.get()?.correlationId ?? 'unknown';
    }

    static getUserId(): string | undefined {
        return this.get()?.userId;
    }

    static getUserRole(): string | undefined {
        return this.get()?.userRole;
    }

    static getIp(): string | undefined {
        return this.get()?.ip;
    }

    static getUserAgent(): string | undefined {
        return this.get()?.userAgent;
    }

    static getStartTime(): number | undefined {
        return this.get()?.startTime;
    }

    // Dùng trong service để set userId sau khi JWT verify
    static setUserId(userId: string): void {
        const store = this.get();
        if (store) store.userId = userId;
    }
}
