ALTER TABLE "parking_sessions"
  ADD COLUMN "agreed_hourly_rate" DOUBLE PRECISION,
  ADD COLUMN "overdue_at" TIMESTAMP(3);
