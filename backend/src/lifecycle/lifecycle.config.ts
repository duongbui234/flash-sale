import { registerAs } from '@nestjs/config';

export type LifecycleConfig = {
    phase1TimeoutMs: number;
    phase2TimeoutMs: number;
    phase3TimeoutMs: number;
};

const num = (key: string, def: number) => Number(process.env[key] ?? def);

export const lifecycleConfig = registerAs(
    'lifecycle',
    (): LifecycleConfig => ({
        phase1TimeoutMs: num('SHUTDOWN_PHASE1_MS', 2000),
        phase2TimeoutMs: num('SHUTDOWN_PHASE2_MS', 20_000),
        phase3TimeoutMs: num('SHUTDOWN_PHASE3_MS', 5000),
    }),
);
