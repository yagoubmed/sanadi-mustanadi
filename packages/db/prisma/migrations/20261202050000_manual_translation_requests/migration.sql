-- Manual translation requests: the document owner opens one per target
-- language; translators propose paragraphs and approval closes the request.
CREATE TYPE "ManualTranslationRequestStatus" AS ENUM ('OPEN', 'COMPLETED');

CREATE TABLE "ManualTranslationRequest" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "targetLanguageId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "status" "ManualTranslationRequestStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ManualTranslationRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ManualTranslationRequest_documentId_targetLanguageId_key" ON "ManualTranslationRequest"("documentId", "targetLanguageId");
CREATE INDEX "ManualTranslationRequest_status_createdAt_idx" ON "ManualTranslationRequest"("status", "createdAt");

ALTER TABLE "ManualTranslationRequest" ADD CONSTRAINT "ManualTranslationRequest_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManualTranslationRequest" ADD CONSTRAINT "ManualTranslationRequest_targetLanguageId_fkey" FOREIGN KEY ("targetLanguageId") REFERENCES "Language"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ManualTranslationRequest" ADD CONSTRAINT "ManualTranslationRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
