// backend/src/resilience/resilient-call.service.ts
import { Injectable } from '@nestjs/common';
import { CircuitBreakerService, CbOptions } from './circuit-breaker.service';
import { RetryService, RetryOptions } from './retry.service';

export type ResilientOptions = {
    cb?: CbOptions;
    retry: Partial<RetryOptions>;
};

@Injectable()
export class ResilientCallService {
    constructor(
        private readonly cb: CircuitBreakerService,
        private readonly retry: RetryService,
    ) {}

    /**
     * Composes CB(Retry(action)) — Pattern A.
     * - Retry runs inside the breaker action
     * - CB sees one sample per execute() call (final outcome after retries)
     * - When CB is OPEN, retries are never attempted (short-circuit)
     */
    execute<T>(name: string, action: () => Promise<T>, opts: ResilientOptions): Promise<T> {
        return this.cb.fire(name, () => this.retry.execute(action, { ...opts.retry, metricsName: name }), opts.cb);
    }
}
