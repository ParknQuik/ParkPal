ALTER TABLE "payments" ADD COLUMN "extension_applied_at" TIMESTAMP(3);
ALTER TABLE "payments" ADD COLUMN "provider_payment_id" TEXT;
ALTER TABLE "payments" ADD COLUMN "refund_status" TEXT;
ALTER TABLE "payments" ADD COLUMN "refund_provider_id" TEXT;
ALTER TABLE "payments" ADD COLUMN "refund_idempotency_key" TEXT;
ALTER TABLE "payments" ADD COLUMN "refund_requested_at" TIMESTAMP(3);
ALTER TABLE "payments" ADD COLUMN "refund_last_attempt_at" TIMESTAMP(3);
ALTER TABLE "payments" ADD COLUMN "refund_error" TEXT;
CREATE UNIQUE INDEX "payments_refund_idempotency_key_key" ON "payments"("refund_idempotency_key");
