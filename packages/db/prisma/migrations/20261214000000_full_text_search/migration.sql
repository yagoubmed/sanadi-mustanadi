-- Add full-text search vector column and GIN index to Document
ALTER TABLE "Document" ADD COLUMN "searchVector" jsonb;

-- Create a GIN index for full-text search
CREATE INDEX "Document_searchVector_idx" ON "Document" USING GIN ("searchVector");

-- Create a trigger to update searchVector when title/description changes
-- The application is responsible for populating searchVector on write
