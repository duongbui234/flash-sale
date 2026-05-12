import { Module } from '@nestjs/common';
import { OutboxModule } from 'src/modules/outbox/outbox.module';
import { ReviewAdminController } from './controllers/review-admin.controller';
import { ProductReviewListController, ReviewController } from './controllers/review.controller';
import { ReviewVoteController } from './controllers/review-vote.controller';
import { ReviewSellerController } from './controllers/review-seller.controller';
import { ReviewService } from './services/review.service';
import { ReviewAggregationService } from './services/review-aggregation.service';
import { ReviewEventDispatcher } from './dispatchers/review-event.dispatcher';
import { ReviewAggregationConsumer } from './consumers/review-aggregation.consumer';
import { ProfanityService } from './services/profanity.service';
import { ReviewReportService } from './services/review-report.service';
import { ReviewAdminService } from './services/review-admin.service';
import { ReviewVoteService } from './services/review-vote.service';

/**
 * ReviewModule — phase 5.5 product reviews.
 *
 * Dependencies:
 *   - PrismaModule, IdempotencyModule, AuthzModule, MessagingModule → @Global() trong AppModule
 *   - OutboxModule → KHÔNG @Global, phải import explicit ở module dùng OutboxWriterService
 *
 * Pipeline cho 1 review:
 *   Controller → ReviewService.create() tx { insert review + emit outbox row }
 *   → OutboxPublisher cron publish → AMQP review.events exchange
 *   → ReviewAggregationConsumer.onCreated → applyCreate + emit rating.aggregated
 *
 * Providers:
 *   - ReviewService (CRUD slice 1 + emit outbox)
 *   - ReviewAggregationService (pure math, dùng bởi consumer)
 *   - ReviewEventDispatcher (typed wrapper outbox writer)
 *   - ReviewAggregationConsumer (@RabbitSubscribe — Golevelup auto-discover)
 */
@Module({
    imports: [OutboxModule],
    controllers: [
        ReviewController,
        ProductReviewListController,
        ReviewAdminController,
        ReviewVoteController,
        ReviewSellerController,
    ],
    providers: [
        ReviewService,
        ReviewAggregationService,
        ReviewEventDispatcher,
        ReviewAggregationConsumer,
        ProfanityService,
        ReviewReportService,
        ReviewAdminService,
        ReviewVoteService,
    ],
    exports: [ReviewService],
})
export class ReviewModule {}
