import Redis from 'ioredis';

/**
 * Flush ALL keys in the test Redis DB (db=1).
 * Called in beforeAll of each E2E spec to start each suite with a clean slate:
 * - Clears rate-limit counters (prevents 429 from login calls across suites)
 * - Clears JWT blocklist (avoids old logouts blocking re-login)
 * - Clears permission caches (AuthzService re-warms on each app bootstrap anyway)
 *
 * This is safe because each E2E spec creates its own NestJS app instance and logs in fresh.
 */
export async function flushRateLimits(): Promise<void> {
    const redis = new Redis({ host: 'localhost', port: 6379, password: '', db: 1 });
    await redis.flushdb();
    await redis.quit();
}
