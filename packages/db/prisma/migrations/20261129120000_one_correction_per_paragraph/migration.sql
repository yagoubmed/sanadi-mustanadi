-- One correction per paragraph per submitter.
-- A "paragraph" is a Translation row (source block + target language). Corrections
-- used to be unique only per version, so the same person could submit several
-- corrections for the same paragraph. This migration backfills the paragraph id,
-- keeps a single correction per (paragraph, submitter), and enforces it in the DB.

ALTER TABLE "TranslationCorrection" ADD COLUMN "translationId" TEXT;
ALTER TABLE "TranslationCorrection" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "TranslationCorrection" tc
SET "translationId" = tv."translationId"
FROM "TranslationVersion" tv
WHERE tv."id" = tc."translationVersionId";

-- Deduplicate historical rows. Prefer an accepted correction (its credit may
-- already be recorded), then the newest proposal; drop every older duplicate.
WITH ranked AS (
  SELECT tc."id",
         ROW_NUMBER() OVER (
           PARTITION BY tv."translationId", tc."proposedById"
           ORDER BY CASE tc."state"
                      WHEN 'ACCEPTED' THEN 0
                      WHEN 'PROPOSED' THEN 1
                      ELSE 2
                    END,
                    tc."createdAt" DESC,
                    tc."id" DESC
         ) AS rn
  FROM "TranslationCorrection" tc
  JOIN "TranslationVersion" tv ON tv."id" = tc."translationVersionId"
)
DELETE FROM "TranslationCorrection"
WHERE "id" IN (SELECT "id" FROM ranked WHERE rn > 1);

ALTER TABLE "TranslationCorrection" ALTER COLUMN "translationId" SET NOT NULL;

CREATE UNIQUE INDEX "TranslationCorrection_translationId_proposedById_key"
  ON "TranslationCorrection"("translationId", "proposedById");

ALTER TABLE "TranslationCorrection"
  ADD CONSTRAINT "TranslationCorrection_translationId_fkey"
  FOREIGN KEY ("translationId") REFERENCES "Translation"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
