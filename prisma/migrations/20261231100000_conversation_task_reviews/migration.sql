-- No customer text or provider credentials. A deleted task must not be recreated by a late retry.
CREATE TABLE "ConversationTaskReview" (
    "operationKey" TEXT PRIMARY KEY,
    "reviewId" UUID NOT NULL UNIQUE,
    "revision" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "reviewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "taskId" TEXT UNIQUE,
    "reminders" INTEGER NOT NULL DEFAULT 0,
    "sync" INTEGER NOT NULL DEFAULT 0
);
