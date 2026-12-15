-- CreateEnum
CREATE TYPE "CreditWordCountStrategy" AS ENUM ('STORED_WORD_COUNT', 'TEXT_WORD_COUNT');

-- CreateTable
CREATE TABLE "TranslationCreditSetting" (
    "id" TEXT NOT NULL,
    "wordCountStrategy" "CreditWordCountStrategy" NOT NULL DEFAULT 'STORED_WORD_COUNT',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TranslationCreditSetting_pkey" PRIMARY KEY ("id")
);
