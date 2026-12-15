-- AI visual suggestions become reviewable, and provider calls become measurable.

-- AlterTable
ALTER TABLE "VisualElement"
  ADD COLUMN "reviewStatus" TEXT NOT NULL DEFAULT 'NOT_REVIEWED',
  ADD COLUMN "reviewedSuggestion" JSONB,
  ADD COLUMN "reviewedById" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewNote" TEXT;

-- Existing extracted suggestions must never be treated as reviewed.
UPDATE "VisualElement"
SET "reviewStatus" = 'PENDING_REVIEW'
WHERE "coordinates"::text LIKE '%"aiSuggestion"%';

-- CreateTable
CREATE TABLE "VisualReviewRecord" (
  "id" TEXT NOT NULL,
  "visualElementId" TEXT NOT NULL,
  "reviewerId" TEXT NOT NULL,
  "decision" TEXT NOT NULL,
  "originalSuggestion" JSONB NOT NULL,
  "reviewedSuggestion" JSONB,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "VisualReviewRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiCallMetric" (
  "id" TEXT NOT NULL,
  "correlationId" TEXT,
  "taskId" TEXT,
  "documentId" TEXT,
  "userId" TEXT,
  "kind" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "queueWaitMs" INTEGER,
  "inputTokens" INTEGER NOT NULL DEFAULT 0,
  "outputTokens" INTEGER NOT NULL DEFAULT 0,
  "pricingKnown" BOOLEAN NOT NULL DEFAULT false,
  "estimatedCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "errorMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AiCallMetric_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "TranslationTask" ADD COLUMN "correlationId" TEXT;

-- CreateIndex
CREATE INDEX "VisualElement_documentId_reviewStatus_idx" ON "VisualElement"("documentId", "reviewStatus");
CREATE INDEX "VisualReviewRecord_visualElementId_createdAt_idx" ON "VisualReviewRecord"("visualElementId", "createdAt");
CREATE INDEX "TranslationTask_correlationId_idx" ON "TranslationTask"("correlationId");
CREATE INDEX "AiCallMetric_correlationId_idx" ON "AiCallMetric"("correlationId");
CREATE INDEX "AiCallMetric_provider_createdAt_idx" ON "AiCallMetric"("provider", "createdAt");
CREATE INDEX "AiCallMetric_documentId_createdAt_idx" ON "AiCallMetric"("documentId", "createdAt");
CREATE INDEX "AiCallMetric_userId_createdAt_idx" ON "AiCallMetric"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "VisualElement" ADD CONSTRAINT "VisualElement_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "VisualReviewRecord" ADD CONSTRAINT "VisualReviewRecord_visualElementId_fkey"
  FOREIGN KEY ("visualElementId") REFERENCES "VisualElement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VisualReviewRecord" ADD CONSTRAINT "VisualReviewRecord_reviewerId_fkey"
  FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
