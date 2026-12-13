-- Translator earnings: admin-managed rates per language pair and a ledger of
-- outstanding debts. Settlement is a manual status change with an audit note;
-- no external payment is performed.

-- CreateEnum
CREATE TYPE "CreditEntrySource" AS ENUM ('TRANSLATION_APPROVAL', 'CORRECTION_ACCEPTED');
CREATE TYPE "CreditEntryStatus" AS ENUM ('OUTSTANDING', 'SETTLED');

-- CreateTable
CREATE TABLE "TranslationCreditRate" (
    "id" TEXT NOT NULL,
    "sourceLanguageId" TEXT NOT NULL,
    "targetLanguageId" TEXT NOT NULL,
    "usdPer100Words" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "correctionFactor" DOUBLE PRECISION NOT NULL DEFAULT 0.25,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TranslationCreditRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TranslationCreditEntry" (
    "id" TEXT NOT NULL,
    "payeeId" TEXT,
    "payeeName" TEXT NOT NULL,
    "payeeEmail" TEXT NOT NULL,
    "sourceType" "CreditEntrySource" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "translationId" TEXT,
    "translationVersionId" TEXT,
    "documentId" TEXT,
    "sourceLanguageCode" TEXT NOT NULL,
    "targetLanguageCode" TEXT NOT NULL,
    "sourceWords" INTEGER NOT NULL,
    "usdPer100Words" DOUBLE PRECISION NOT NULL,
    "factor" DOUBLE PRECISION NOT NULL,
    "amountUsd" DOUBLE PRECISION NOT NULL,
    "rateId" TEXT,
    "rateSource" TEXT NOT NULL DEFAULT 'default',
    "status" "CreditEntryStatus" NOT NULL DEFAULT 'OUTSTANDING',
    "settledById" TEXT,
    "settledAt" TIMESTAMP(3),
    "settlementNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TranslationCreditEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TranslationCreditRate_sourceLanguageId_targetLanguageId_key" ON "TranslationCreditRate"("sourceLanguageId", "targetLanguageId");
CREATE INDEX "TranslationCreditRate_isActive_idx" ON "TranslationCreditRate"("isActive");
CREATE UNIQUE INDEX "TranslationCreditEntry_sourceType_sourceId_key" ON "TranslationCreditEntry"("sourceType", "sourceId");
CREATE INDEX "TranslationCreditEntry_payeeId_status_createdAt_idx" ON "TranslationCreditEntry"("payeeId", "status", "createdAt");
CREATE INDEX "TranslationCreditEntry_status_createdAt_idx" ON "TranslationCreditEntry"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "TranslationCreditRate" ADD CONSTRAINT "TranslationCreditRate_sourceLanguageId_fkey" FOREIGN KEY ("sourceLanguageId") REFERENCES "Language"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TranslationCreditRate" ADD CONSTRAINT "TranslationCreditRate_targetLanguageId_fkey" FOREIGN KEY ("targetLanguageId") REFERENCES "Language"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TranslationCreditEntry" ADD CONSTRAINT "TranslationCreditEntry_payeeId_fkey" FOREIGN KEY ("payeeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TranslationCreditEntry" ADD CONSTRAINT "TranslationCreditEntry_settledById_fkey" FOREIGN KEY ("settledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
