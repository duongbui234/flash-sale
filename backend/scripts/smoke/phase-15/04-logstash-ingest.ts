/**
 * Phase 15 Smoke 04 — Send JSON log to Logstash TCP → query ES index.
 *
 * Note: Logstash TCP port mapped 5001 → 5000 on host (5000 used by macOS AirPlay).
 */
import { connect } from 'net';

const LS_HOST = process.env.LOGSTASH_HOST ?? 'localhost';
const LS_PORT = Number(process.env.LOGSTASH_TCP_PORT ?? 5001);
const ES = process.env.ES_URL ?? 'http://localhost:9200';

interface ESResponse {
    hits: { total: { value: number } };
}

async function send(payload: Record<string, unknown>): Promise<void> {
    return new Promise((resolve, reject) => {
        const sock = connect(LS_PORT, LS_HOST, () => {
            sock.write(JSON.stringify(payload) + '\n', () => {
                sock.end();
                resolve();
            });
        });
        sock.on('error', reject);
    });
}

async function main() {
    const marker = `smoke-04-${Date.now()}`;
    await send({
        '@timestamp': new Date().toISOString(),
        level: 'info',
        message: marker,
        service: 'flash-sale-smoke',
    });

    // Wait for ES indexing
    await new Promise((r) => setTimeout(r, 3000));

    const res = await fetch(`${ES}/logs-flash-sale-*/_search?q=message:${marker}`);
    const json = (await res.json()) as ESResponse;
    if (json.hits.total.value === 0) {
        console.error(`FAIL: marker not found in ES after 3s`);
        process.exit(1);
    }
    console.log(`PASS: log ingested via Logstash → ES (${json.hits.total.value} hits)`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
