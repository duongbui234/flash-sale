ALTER TABLE "trading"."payments"
  ADD CONSTRAINT chk_payment_amount_positive CHECK (amount > 0),
  ADD CONSTRAINT chk_payment_refunded_amount_nonneg CHECK (refunded_amount >= 0),
  ADD CONSTRAINT chk_payment_refunded_lte_amount CHECK (refunded_amount <= amount);

ALTER TABLE "trading"."payment_transactions"
  ADD CONSTRAINT chk_pt_amount_positive CHECK (amount > 0);

-- Partial UNIQUE: max 1 PENDING payment per groupId (cho phép user retry sau FAIL/EXPIRED)
CREATE UNIQUE INDEX uq_one_pending_payment_per_group
  ON "trading"."payments" (group_id)
  WHERE status = 'PENDING';

-- Documentation
COMMENT ON CONSTRAINT chk_payment_refunded_lte_amount ON "trading"."payments"
  IS 'Phase 8: refundedAmount = 0 hoặc = amount (full refund only). Phase 12 sẽ cho partial.';

COMMENT ON INDEX "trading"."uq_one_pending_payment_per_group"
  IS 'Max 1 PENDING per groupId. FAILED/EXPIRED có thể coexist (user retry).';