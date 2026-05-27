import { Injectable } from '@nestjs/common';
import { HealthCheckError, HealthIndicator, HealthIndicatorResult } from '@nestjs/terminus';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';

/**
 * Phase 13 Spec 2 — RabbitMQ readiness check via AmqpConnection.connected.
 *
 * `amqp-connection-manager` (used by @golevelup/nestjs-rabbitmq) maintains
 * connection state on its background reconnect loop; checking `.connected`
 * is O(1) — no broker roundtrip needed.
 */
@Injectable()
export class RabbitMqHealthIndicator extends HealthIndicator {
    constructor(private readonly amqp: AmqpConnection) {
        super();
    }

    isHealthy(key = 'rabbitmq'): Promise<HealthIndicatorResult> {
        const connected = this.amqp.connected;
        const result = this.getStatus(key, connected, { connected });
        if (connected) return Promise.resolve(result);
        return Promise.reject(new HealthCheckError('RabbitMQ disconnected', result));
    }
}
