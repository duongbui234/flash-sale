/**
 * Phase 14 Smoke 06 — Pub/Sub invalidation propagates within 200ms.
 * Requires: Redis running on localhost:6379 (or REDIS_HOST/REDIS_PORT envs).
 *
 * Simulates: instance A publishes invalidation → independent subscriber receives.
 */
import Redis from 'ioredis';

const HOST = process.env.REDIS_HOST ?? 'localhost';
const PORT = Number(process.env.REDIS_PORT ?? 6379);
const CHANNEL = 'feature-flags:invalidate';

async function main() {
    const publisher = new Redis({ host: HOST, port: PORT });
    const subscriber = new Redis({ host: HOST, port: PORT });

    const received: Array<{ flagName: string; at: number }> = [];
    const start = Date.now();

    subscriber.on('message', (ch, raw) => {
        if (ch !== CHANNEL) return;
        try {
            const msg = JSON.parse(raw) as { flagName: string; version: number };
            received.push({ flagName: msg.flagName, at: Date.now() - start });
        } catch {
            /* skip */
        }
    });

    await subscriber.subscribe(CHANNEL);

    // Publish 3 invalidations
    await publisher.publish(
        CHANNEL,
        JSON.stringify({ flagName: 'smoke_06_a', version: 1, action: 'updated' }),
    );
    await publisher.publish(
        CHANNEL,
        JSON.stringify({ flagName: 'smoke_06_b', version: 1, action: 'updated' }),
    );
    await publisher.publish(
        CHANNEL,
        JSON.stringify({ flagName: 'smoke_06_c', version: 1, action: 'deleted' }),
    );

    // Wait up to 500ms for all 3 to arrive
    const deadline = Date.now() + 500;
    while (received.length < 3 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
    }

    await subscriber.unsubscribe(CHANNEL);
    await subscriber.quit();
    await publisher.quit();

    if (received.length !== 3) {
        console.error(`FAIL: expected 3 messages, got ${received.length}`);
        process.exit(1);
    }

    const maxLag = Math.max(...received.map((r) => r.at));
    if (maxLag > 200) {
        console.error(`FAIL: invalidation lag ${maxLag}ms exceeds 200ms threshold`);
        process.exit(1);
    }

    console.log(`PASS: 3 messages received, max lag ${maxLag}ms (<200ms)`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
