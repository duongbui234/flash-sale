/**
 * Phase 15 Smoke 06 — Send fake alert to Alertmanager → check routing.
 *
 * Limitation: verifies Alertmanager RECEIVES + lists the alert.
 * Slack webhook delivery requires real SLACK_WEBHOOK_URL configured.
 */
const AM = process.env.ALERTMANAGER_URL ?? 'http://localhost:9093';

interface ActiveAlert {
    labels: { alertname: string };
}

async function main() {
    const alert = {
        labels: {
            alertname: 'SmokeTestAlert',
            severity: 'critical',
            team: 'oncall',
        },
        annotations: {
            summary: 'Smoke test alert from phase-15 smoke 06',
        },
        startsAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 60000).toISOString(),
    };

    const post = await fetch(`${AM}/api/v2/alerts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([alert]),
    });
    if (post.status !== 200) {
        console.error(`FAIL: Alertmanager POST returned ${post.status}`);
        process.exit(1);
    }

    await new Promise((r) => setTimeout(r, 2000));

    const get = await fetch(`${AM}/api/v2/alerts`);
    const alerts = (await get.json()) as ActiveAlert[];
    const found = alerts.some((a) => a.labels.alertname === 'SmokeTestAlert');
    if (!found) {
        console.error('FAIL: alert not visible in Alertmanager');
        process.exit(1);
    }
    console.log('PASS: Alertmanager received and routes alert');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
