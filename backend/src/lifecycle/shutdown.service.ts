import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { lifecycleConfig } from './lifecycle.config';
import { LifecycleMetrics } from './lifecycle.metrics';

export type ShutdownHook = () => Promise<void> | void;

type Registration = {
    name: string;
    hook: ShutdownHook;
    timeoutMs?: number;
};

@Injectable()
export class ShutdownService {
    private readonly logger = new Logger(ShutdownService.name);
    private readonly phase1: Registration[] = [];
    private readonly phase2: Registration[] = [];
    private readonly phase3: Registration[] = [];
    private inProgress = false;

    constructor(
        @Inject(lifecycleConfig.KEY) private readonly cfg: ConfigType<typeof lifecycleConfig>,
        private readonly metrics: LifecycleMetrics,
    ) {}

    registerPhase1(name: string, hook: ShutdownHook, timeoutMs?: number): void {
        this.phase1.push({ name, hook, timeoutMs });
    }
    registerPhase2(name: string, hook: ShutdownHook, timeoutMs?: number): void {
        this.phase2.push({ name, hook, timeoutMs });
    }
    registerPhase3(name: string, hook: ShutdownHook, timeoutMs?: number): void {
        this.phase3.push({ name, hook, timeoutMs });
    }

    async run(signal: 'SIGTERM' | 'SIGINT' | 'manual'): Promise<void> {
        if (this.inProgress) {
            this.logger.warn({ event: 'shutdown_already_in_progress', signal });
            return;
        }
        this.inProgress = true;
        this.logger.warn({ event: 'shutdown_start', signal });

        let outcome: 'completed' | 'timeout-hard-exit' = 'completed';
        try {
            await this.runPhase('1', this.phase1, this.cfg.phase1TimeoutMs);
            await this.runPhase('2', this.phase2, this.cfg.phase2TimeoutMs);
            await this.runPhase('3', this.phase3, this.cfg.phase3TimeoutMs);
        } catch (err) {
            outcome = 'timeout-hard-exit';
            this.logger.error({ event: 'shutdown_phase_error', err: (err as Error).message });
        }

        this.metrics.shutdownTotal.inc({ signal, outcome });
        this.logger.warn({ event: 'shutdown_complete', signal, outcome });

        // Hard exit — never trust event loop to drain naturally
        process.exit(outcome === 'completed' ? 0 : 1);
    }

    private async runPhase(phaseLabel: '1' | '2' | '3', regs: Registration[], phaseTimeoutMs: number): Promise<void> {
        const phaseStart = Date.now();
        const phaseDeadline = phaseStart + phaseTimeoutMs;

        for (const reg of regs) {
            const remaining = Math.max(0, phaseDeadline - Date.now());
            const hookTimeout = Math.min(reg.timeoutMs ?? phaseTimeoutMs, remaining);
            const hookStart = Date.now();
            const result = await this.runHook(phaseLabel, reg, hookTimeout);
            const durSec = (Date.now() - hookStart) / 1000;
            this.metrics.hookDuration.observe({ phase: phaseLabel, name: reg.name, outcome: result }, durSec);
        }

        const phaseDurSec = (Date.now() - phaseStart) / 1000;
        this.metrics.phaseDuration.observe({ phase: phaseLabel }, phaseDurSec);
        this.logger.log({ event: 'shutdown_phase_done', phase: phaseLabel, duration_ms: Date.now() - phaseStart });
    }

    private async runHook(
        phaseLabel: string,
        reg: Registration,
        timeoutMs: number,
    ): Promise<'ok' | 'timeout' | 'error'> {
        let timer: NodeJS.Timeout | undefined;
        try {
            await Promise.race([
                Promise.resolve(reg.hook()),
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error(`hook timeout ${reg.name}`)), timeoutMs);
                }),
            ]);
            return 'ok';
        } catch (err) {
            const msg = (err as Error).message ?? '';
            if (msg.startsWith('hook timeout')) {
                this.logger.warn({ event: 'shutdown_hook_timeout', phase: phaseLabel, name: reg.name });
                return 'timeout';
            }
            this.logger.error({ event: 'shutdown_hook_error', phase: phaseLabel, name: reg.name, err: msg });
            return 'error';
        } finally {
            if (timer) clearTimeout(timer);
        }
    }
}
