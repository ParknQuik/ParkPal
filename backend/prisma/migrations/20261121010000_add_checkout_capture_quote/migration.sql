ALTER TABLE "payments"
    ADD COLUMN "checkout_capture_requested_at" TIMESTAMP(3),
    ADD COLUMN "checkout_capture_amount" DOUBLE PRECISION,
    ADD COLUMN "checkout_parking_due" DOUBLE PRECISION;
