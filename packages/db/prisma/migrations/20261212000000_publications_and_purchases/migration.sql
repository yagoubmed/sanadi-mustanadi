-- Visitor-facing PDF publications (original or fully approved translation)
-- with an optional sale price and a manually confirmed purchase flow.
CREATE TYPE "PublicationAccess" AS ENUM ('FREE', 'PAID');
CREATE TYPE "PublicationStatus" AS ENUM ('PROCESSING', 'PUBLISHED', 'FAILED', 'UNPUBLISHED');
CREATE TYPE "PurchaseStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED', 'REFUNDED');

CREATE TABLE "DocumentPublication" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "languageId" TEXT NOT NULL,
    "isOriginal" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "access" "PublicationAccess" NOT NULL DEFAULT 'FREE',
    "priceCents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "PublicationStatus" NOT NULL DEFAULT 'PROCESSING',
    "generatedFileId" TEXT,
    "publishedById" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "salesCount" INTEGER NOT NULL DEFAULT 0,
    "grossCents" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentPublication_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DocumentPurchase" (
    "id" TEXT NOT NULL,
    "publicationId" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "PurchaseStatus" NOT NULL DEFAULT 'PENDING',
    "paymentMethod" TEXT NOT NULL DEFAULT 'MANUAL',
    "paymentReference" TEXT,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentPurchase_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DocumentPublication_documentId_languageId_key" ON "DocumentPublication"("documentId", "languageId");
CREATE UNIQUE INDEX "DocumentPublication_generatedFileId_key" ON "DocumentPublication"("generatedFileId");
CREATE INDEX "DocumentPublication_status_publishedAt_idx" ON "DocumentPublication"("status", "publishedAt");
CREATE INDEX "DocumentPublication_documentId_idx" ON "DocumentPublication"("documentId");
CREATE UNIQUE INDEX "DocumentPurchase_publicationId_buyerId_key" ON "DocumentPurchase"("publicationId", "buyerId");
CREATE INDEX "DocumentPurchase_buyerId_createdAt_idx" ON "DocumentPurchase"("buyerId", "createdAt");
CREATE INDEX "DocumentPurchase_status_createdAt_idx" ON "DocumentPurchase"("status", "createdAt");

ALTER TABLE "DocumentPublication" ADD CONSTRAINT "DocumentPublication_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentPublication" ADD CONSTRAINT "DocumentPublication_languageId_fkey" FOREIGN KEY ("languageId") REFERENCES "Language"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DocumentPublication" ADD CONSTRAINT "DocumentPublication_generatedFileId_fkey" FOREIGN KEY ("generatedFileId") REFERENCES "GeneratedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DocumentPublication" ADD CONSTRAINT "DocumentPublication_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DocumentPurchase" ADD CONSTRAINT "DocumentPurchase_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "DocumentPublication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentPurchase" ADD CONSTRAINT "DocumentPurchase_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentPurchase" ADD CONSTRAINT "DocumentPurchase_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
