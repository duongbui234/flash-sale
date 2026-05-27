// backend/src/resilience/circuit-breaker.service.ts
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import CircuitBreaker from 'opossum';
import { ResilienceMetrics } from './resilience.metrics';
import { resilienceConfig, CbTargetConfig } from './resilience.config';

export type CbOptions = Partial<CbTargetConfig>;
export type CbState = 'CLOSED' | 'OPEN' | 'HALF_OPEN' | 'UNINITIALIZED';

/**
 * Sticky breaker per `name` (opossum rolling stats accumulate across calls),
 * action supplied per-fire as opossum's `breaker.fire(action)` argument.
 * Avoids shared mutable state — concurrent fires don't cross-pollinate actions.
 *
 * Trade-off: per-call `override` honored only on first call for a given name
 * (breaker creation). Subsequent overrides ignored. Use per-name config in
 * resilience.config.ts as source of truth.
 */
type AsyncAction = () => Promise<unknown>;
type Breaker = CircuitBreaker<[AsyncAction], unknown>;

@Injectable()
export class CircuitBreakerService {
    private readonly logger = new Logger(CircuitBreakerService.name);
    private readonly breakers = new Map<string, Breaker>();

    constructor(
        @Inject(resilienceConfig.KEY) private readonly cfg: ConfigType<typeof resilienceConfig>,
        private readonly metrics: ResilienceMetrics,
    ) {}

    async fire<T>(name: string, action: () => Promise<T>, override?: CbOptions): Promise<T> {
        const breaker = this.getOrCreate(name, override);
        try {
            const result = (await breaker.fire(action)) as T;
            this.metrics.cbCalls.inc({ name, outcome: 'success' });
            return result;
        } catch (err) {
            this.metrics.cbCalls.inc({ name, outcome: this.classifyOutcome(err) });
            throw err;
        }
    }

    isOpen(name: string): boolean {
        return this.breakers.get(name)?.opened ?? false;
    }

    getState(name: string): CbState {
        const b = this.breakers.get(name);
        if (!b) return 'UNINITIALIZED';
        if (b.opened) return 'OPEN';
        if (b.halfOpen) return 'HALF_OPEN';
        return 'CLOSED';
    }

    private getOrCreate(name: string, override?: CbOptions): Breaker {
        const existing = this.breakers.get(name);
        if (existing) return existing;

        const base = this.cfg.targets[name] ?? this.defaultConfig();
        const opts = { ...base, ...override, name };

        // Wrapped fn takes per-call action as argument — opossum forwards
        // breaker.fire(action) into here. No shared mutable state.
        const breaker = new CircuitBreaker((action: AsyncAction) => action(), opts);

        breaker.on('open', () => {
            this.logger.warn({ event: 'cb_state', name, from: 'CLOSED', to: 'OPEN' });
            this.metrics.cbStateTransitions.inc({ name, from: 'CLOSED', to: 'OPEN' });
            this.metrics.cbState.set({ name }, 2);
        });
        breaker.on('halfOpen', () => {
            this.logger.log({ event: 'cb_state', name, from: 'OPEN', to: 'HALF_OPEN' });
            this.metrics.cbStateTransitions.inc({ name, from: 'OPEN', to: 'HALF_OPEN' });
            this.metrics.cbState.set({ name }, 1);
        });
        breaker.on('close', () => {
            this.logger.log({ event: 'cb_state', name, to: 'CLOSED' });
            this.metrics.cbStateTransitions.inc({ name, from: 'HALF_OPEN', to: 'CLOSED' });
            this.metrics.cbState.set({ name }, 0);
        });

        this.breakers.set(name, breaker);
        return breaker;
    }

    private classifyOutcome(err: unknown): 'fail' | 'short-circuit' | 'timeout' {
        const msg = (err as Error)?.message ?? '';
        if (msg.includes('Breaker is open')) return 'short-circuit';
        if (msg.toLowerCase().includes('timed out') || msg.toLowerCase().includes('timeout')) return 'timeout';
        return 'fail';
    }

    private defaultConfig(): CbTargetConfig {
        return {
            timeout: 3000,
            errorThresholdPercentage: 50,
            volumeThreshold: 5,
            rollingCountTimeout: 10_000,
            resetTimeout: 30_000,
        };
    }
}
