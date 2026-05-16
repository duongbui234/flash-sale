import { Inject, Injectable } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { HealthCheckError, HealthIndicator, HealthIndicatorResult } from '@nestjs/terminus';
import { ELASTICSEARCH_CLIENT } from './elasticsearch-client.provider';

/**
 * Terminus indicator cho Elasticsearch — ping cluster health endpoint.
 * Coi 'green'/'yellow' là healthy (single-node luôn yellow vì không replica).
 */
@Injectable()
export class ElasticsearchHealthIndicator extends HealthIndicator {
    constructor(@Inject(ELASTICSEARCH_CLIENT) private readonly client: Client) {
        super();
    }

    async isHealthy(key = 'elasticsearch'): Promise<HealthIndicatorResult> {
        try {
            const health = await this.client.cluster.health({}, { requestTimeout: 1500 });
            const isUp = ['green', 'yellow'].includes(health.status);
            // KHÔNG dùng key 'status' trong data — sẽ override status: 'up'/'down' của Terminus
            // và khiến Terminus drop kết quả khỏi info/error/details.
            const result = this.getStatus(key, isUp, { cluster: health.status });
            if (!isUp) {
                throw new HealthCheckError('Elasticsearch unhealthy', result);
            }
            return result;
        } catch (err) {
            throw new HealthCheckError(
                'Elasticsearch check failed',
                this.getStatus(key, false, { message: (err as Error).message }),
            );
        }
    }
}
