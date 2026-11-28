CREATE TABLE "scheduled_task_runs" (
    "task" TEXT NOT NULL,
    "scheduled_for" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL,
    "completed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "scheduled_task_runs_pkey" PRIMARY KEY ("task", "scheduled_for")
);
