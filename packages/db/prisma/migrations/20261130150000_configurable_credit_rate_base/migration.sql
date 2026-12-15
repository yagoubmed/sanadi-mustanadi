-- Replace the fixed "USD per 100 words" price with an admin-defined amount and word base.
ALTER TABLE "TranslationCreditRate" RENAME COLUMN "usdPer100Words" TO "usdPerWords";
ALTER TABLE "TranslationCreditRate" ADD COLUMN "wordBase" INTEGER NOT NULL DEFAULT 100;

ALTER TABLE "TranslationCreditEntry" RENAME COLUMN "usdPer100Words" TO "usdPerWords";
ALTER TABLE "TranslationCreditEntry" ADD COLUMN "wordBase" INTEGER NOT NULL DEFAULT 100;

-- Remove the reverted global word-count strategy feature.
DROP TABLE IF EXISTS "TranslationCreditSetting";
DROP TYPE IF EXISTS "CreditWordCountStrategy";
