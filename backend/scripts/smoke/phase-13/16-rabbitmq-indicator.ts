/**
 * Phase 13 Smoke 16 — RabbitMqHealthIndicator returns up/down based on AmqpConnection.connected.
 *
 * Standalone: stub AmqpConnection to avoid running a broker.
 */
import { RabbitMqHealthIndicator } from '../../../src/health/rabbitmq.health';
import { HealthCheckError } from '@nestjs/terminus';
import type { AmqpConnection } from '@golevelup/nestjs-rabbitmq';

async function main() {
    const upStub = { connected: true } as unknown as AmqpConnection;
    const downStub = { connected: false } as unknown as AmqpConnection;

    const upIndicator = new RabbitMqHealthIndicator(upStub);
    const downIndicator = new RabbitMqHealthIndicator(downStub);

    // Up case
    const upResult = await upIndicator.isHealthy('rabbitmq');
    if (upResult.rabbitmq?.status !== 'up') {
        console.error(`FAIL: connected=true expected status=up, got ${JSON.stringify(upResult)}`);
        process.exit(1);
    }

    // Down case — throws HealthCheckError
    try {
        await downIndicator.isHealthy('rabbitmq');
        console.error('FAIL: connected=false expected throw, got resolve');
        process.exit(1);
    } catch (err) {
        if (!(err instanceof HealthCheckError)) {
            console.error(`FAIL: connected=false threw ${(err as Error).constructor.name}, expected HealthCheckError`);
            process.exit(1);
        }
    }

    console.log('PASS: RabbitMqHealthIndicator up→status=up, down→HealthCheckError');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
