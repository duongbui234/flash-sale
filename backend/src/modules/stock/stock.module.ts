import { Global, Module } from '@nestjs/common';
import { StockService } from './stock.service';

// ============================================================================
// StockModule — extract từ checkout (Phase 6) thành service riêng cho Phase 7+.
//
// @Global() vì StockService cần inject vào nhiều module:
//   - CheckoutService (refactor Step 9 dùng reserveStock)
//   - StockReservationConsumer (Step 7 — releaseStock khi order.cancelled)
//   - OrderService.transition (Step 12 — confirmSold khi order.completed)
//   - OrderExpiry cron (Step 15 — releaseStock khi auto-cancel timeout)
// ============================================================================

@Global()
@Module({
    providers: [StockService],
    exports: [StockService],
})
export class StockModule {}
