-- Uploaded files are fingerprinted so the same content is not stored repeatedly
-- for the same owner. Existing documents remain valid with a null fingerprint.

-- AlterTable
ALTER TABLE "Document"
  ADD COLUMN "contentHash" TEXT;

-- CreateIndex
CREATE INDEX "Document_ownerId_contentHash_idx" ON "Document"("ownerId", "contentHash");
